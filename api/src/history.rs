use axum::{Json as JsonBody, extract::State};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, Row, postgres::PgRow};

use crate::{
    Shared,
    http::{ApiError, ApiResult, Path, Query},
    protocol::{ChannelKey, Value},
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
    time: DateTime<Utc>,
    value: Value,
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
    key: String,
    device: String,
    #[serde(flatten)]
    #[sqlx(flatten)]
    last: Sample,
}

pub async fn list_channels(State(app): State<Shared>) -> ApiResult<JsonBody<Vec<Channel>>> {
    let _turn = app.history_turns.acquire().await;
    let channels = sqlx::query_as(
        "SELECT DISTINCT ON (channel) channel AS key, device, time, value, text FROM sample ORDER BY channel DESC, time DESC",
    )
    .fetch_all(&app.pools.requests)
    .await?;
    Ok(JsonBody(channels))
}

#[derive(Deserialize)]
pub struct HistoryQuery {
    start: Option<DateTime<Utc>>,
    end: Option<DateTime<Utc>>,
    limit: Option<i64>,
    step: Option<f64>,
}

pub async fn channel_history(
    State(app): State<Shared>,
    Path(key): Path<ChannelKey>,
    Query(query): Query<HistoryQuery>,
) -> ApiResult<JsonBody<Vec<Sample>>> {
    let limit = check_limit(query.limit)?;
    if query.step.is_some_and(|step| !(0.001..=DAY_SECONDS).contains(&step)) {
        return Err(ApiError::invalid(format!("step is 0.001 to {DAY_SECONDS} seconds")));
    }
    let sql = if query.step.is_some() {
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
    if let Some(step) = query.step {
        request = request.bind(step);
    }
    let _turn = app.history_turns.acquire().await;
    Ok(JsonBody(request.fetch_all(&app.pools.requests).await?))
}
