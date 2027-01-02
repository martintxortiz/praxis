use axum::extract::State;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, PgPool, Row, postgres::PgRow};

use crate::{
    Shared,
    http::{ApiError, ApiResult, Json, Path, Query},
    protocol::{ChannelKey, Value},
    rules::DataType,
};

const DEFAULT_LIMIT: i64 = 1000;
const MAX_LIMIT: i64 = 10_000;
const DAY_SECONDS: f64 = 86_400.0;

pub fn check_limit(limit: Option<i64>) -> ApiResult<i64> {
    let limit = limit.unwrap_or(DEFAULT_LIMIT);
    if (1..=MAX_LIMIT).contains(&limit) { Ok(limit) } else { Err(ApiError::invalid(format!("limit is 1 to {MAX_LIMIT}"))) }
}

#[derive(Serialize)]
pub struct Sample {
    pub(crate) time: DateTime<Utc>,
    pub(crate) value: Value,
}

impl FromRow<'_, PgRow> for Sample {
    fn from_row(row: &PgRow) -> sqlx::Result<Self> {
        let text: Option<String> = row.try_get("text")?;
        let number: Option<f64> = row.try_get("value")?;
        let value = text.map(|text| Value::Text(text.into())).or(number.map(Value::Number)).unwrap_or(Value::Missing);
        Ok(Self { time: row.try_get("time")?, value })
    }
}

#[derive(Serialize, FromRow)]
pub struct Channel {
    pub(crate) key: String,
    pub(crate) device: String,
    #[serde(flatten)]
    #[sqlx(flatten)]
    pub(crate) last: Sample,
}

pub async fn latest_samples(pool: &PgPool) -> sqlx::Result<Vec<Channel>> {
    // Plan each range separately. A database with thousands of old chunks can exhaust the lock
    // table before the first row of an unrestricted query, including when the API starts.
    let ranges: Vec<(DateTime<Utc>, DateTime<Utc>)> = sqlx::query_as(
        "SELECT min(range_start), max(range_end) FROM (
             SELECT range_start, range_end, (row_number() OVER (ORDER BY range_start) - 1) / 128 AS part
             FROM timescaledb_information.chunks WHERE hypertable_schema = current_schema() AND hypertable_name = 'sample'
         ) AS chunks GROUP BY part ORDER BY part DESC",
    )
    .fetch_all(pool)
    .await?;
    let mut latest = std::collections::BTreeMap::new();
    for (start, end) in ranges {
        // Step through the index once per channel instead of scanning the entire range.
        let rows: Vec<Channel> = sqlx::query_as(
            "WITH RECURSIVE known AS (
                 (SELECT channel FROM sample WHERE time >= $1 AND time < $2 ORDER BY channel DESC LIMIT 1)
                 UNION ALL
                 SELECT (SELECT channel FROM sample WHERE time >= $1 AND time < $2 AND channel < known.channel ORDER BY channel DESC LIMIT 1)
                 FROM known WHERE known.channel IS NOT NULL
             )
             SELECT last.* FROM known CROSS JOIN LATERAL (
                 SELECT channel AS key, device, time, value, text FROM sample
                 WHERE time >= $1 AND time < $2 AND channel = known.channel ORDER BY time DESC LIMIT 1
             ) AS last WHERE known.channel IS NOT NULL",
        )
        .bind(start).bind(end).persistent(false).fetch_all(pool).await?;
        for row in rows {
            latest.entry(row.key.clone()).or_insert(row);
        }
    }
    Ok(latest.into_values().rev().collect())
}

pub async fn list_channels(State(app): State<Shared>) -> ApiResult<Json<Vec<Channel>>> {
    let _turn = app.history_turns.acquire().await;
    Ok(Json(latest_samples(&app.pools.requests).await?))
}

#[derive(Deserialize)]
pub struct HistoryQuery {
    start: Option<DateTime<Utc>>,
    end: Option<DateTime<Utc>>,
    limit: Option<i64>,
    step: Option<f64>,
    #[serde(default)]
    before: bool,
}

pub async fn channel_history(
    State(app): State<Shared>,
    Path(key): Path<ChannelKey>,
    Query(query): Query<HistoryQuery>,
) -> ApiResult<Json<Vec<Sample>>> {
    let limit = check_limit(query.limit)?;
    if query.step.is_some_and(|step| !(0.001..=DAY_SECONDS).contains(&step)) {
        return Err(ApiError::invalid(format!("step is 0.001 to {DAY_SECONDS} seconds")));
    }
    let is_text = app.catalog.get().channel_types.get(&key) == Some(&DataType::Str);
    let step = if is_text { None } else { query.step };
    let sql = if step.is_some() {
        "SELECT DISTINCT unnest(ARRAY[coalesce(first(time, value), min(time)), coalesce(last(time, value), min(time))]) AS time,
             unnest(ARRAY[min(value), max(value)]) AS value, NULL::text AS text
         FROM sample
         WHERE channel = $1 AND time >= coalesce($2, '-infinity'::timestamptz) AND time <= coalesce($3, 'infinity'::timestamptz)
         GROUP BY time_bucket(make_interval(secs => $5), time)
         ORDER BY time DESC LIMIT $4"
    } else {
        "SELECT time, value, text FROM sample
         WHERE channel = $1 AND time >= coalesce($2, '-infinity'::timestamptz) AND time <= coalesce($3, 'infinity'::timestamptz)
         ORDER BY time DESC LIMIT $4"
    };
    let mut request = sqlx::query_as(sql).bind(key.as_str()).bind(query.start).bind(query.end).bind(limit);
    if let Some(step) = step {
        request = request.bind(step);
    }
    let _turn = app.history_turns.acquire().await;
    let mut samples: Vec<Sample> = request.fetch_all(&app.pools.requests).await?;
    if query.before
        && let Some(start) = query.start
    {
        let leading: Option<Sample> =
            sqlx::query_as("SELECT time, value, text FROM sample WHERE channel = $1 AND time < $2 ORDER BY time DESC LIMIT 1")
                .bind(key.as_str())
                .bind(start)
                .fetch_optional(&app.pools.requests)
                .await?;
        if let Some(sample) = leading {
            samples.push(sample);
        }
    }
    Ok(Json(samples))
}
