use std::{env, error::Error, io, time::Duration};

use sqlx::{
    Connection, PgPool, Postgres, Transaction,
    postgres::{PgConnectOptions, PgPoolOptions},
};
use tokio::time;

use crate::rules::Tree;

const MIGRATIONS: [(&str, &str); 12] = [
    ("0001", include_str!("../migrations/0001_nodes_and_samples.sql")),
    ("0002", include_str!("../migrations/0002_command_log_and_clock_offset.sql")),
    ("0003", include_str!("../migrations/0003_device_session_and_telemetry_gap.sql")),
    ("0004", include_str!("../migrations/0004_event.sql")),
    ("0005", include_str!("../migrations/0005_event_system.sql")),
    ("0006", include_str!("../migrations/0006_event_device.sql")),
    ("0007", include_str!("../migrations/0007_users_and_device_keys.sql")),
    ("0008", include_str!("../migrations/0008_api_key.sql")),
    ("0009", include_str!("../migrations/0009_deletion.sql")),
    ("0010", include_str!("../migrations/0010_indexes.sql")),
    ("0011", include_str!("../migrations/0011_telemetry_conflicts.sql")),
    ("0012", include_str!("../migrations/0012_event_progress.sql")),
];
const MIGRATION_LOCK: i64 = 7_243_392_201;

pub const GIVE_UP: Duration = Duration::from_secs(60);
const CHECK: Duration = Duration::from_secs(3);

pub struct Pools {
    pub background: PgPool,
    pub requests: PgPool,
    pub storage: PgPool,
}

pub async fn connect() -> Result<Pools, Box<dyn Error>> {
    let options = connect_options()?.options([("idle_in_transaction_session_timeout", "30s")]);
    let background = pool_options().max_connections(8).connect_with(options.clone()).await?;
    let requests = pool_options()
        .max_connections(15)
        .acquire_timeout(Duration::from_secs(10))
        .connect_lazy_with(options.clone().options([("statement_timeout", "10s")]));
    let storage = pool_options().max_connections(1).connect_lazy_with(options.options([
        ("lock_timeout", "500ms"),
        ("timescaledb.max_tuples_decompressed_per_dml_transaction", "0"),
        ("plan_cache_mode", "force_custom_plan"),
    ]));
    Ok(Pools { background, requests, storage })
}

fn pool_options() -> PgPoolOptions {
    PgPoolOptions::new()
        .test_before_acquire(false)
        .before_acquire(|connection, _| Box::pin(async move { limit(CHECK, connection.ping()).await.map(|()| true) }))
}

pub async fn limit<T>(limit: Duration, work: impl Future<Output = sqlx::Result<T>>) -> sqlx::Result<T> {
    let too_late = || io::Error::new(io::ErrorKind::TimedOut, format!("the database did not answer for {} seconds", limit.as_secs()));
    time::timeout(limit, work).await.unwrap_or_else(|_| Err(too_late().into()))
}

fn connect_options() -> Result<PgConnectOptions, Box<dyn Error>> {
    if let Some(url) = env::var("DATABASE_URL").ok().filter(|url| !url.is_empty()) {
        return Ok(url.parse()?);
    }
    let required = |name: &str| env::var(name).map_err(|_| format!("Set DATABASE_URL or {name}"));
    Ok(PgConnectOptions::new_without_pgpass()
        .host(&env::var("POSTGRES_HOST").unwrap_or_else(|_| "db".into()))
        .port(env::var("POSTGRES_PORT").map_or(Ok(5432), |port| port.parse())?)
        .username(&required("POSTGRES_USER")?)
        .password(&required("POSTGRES_PASSWORD")?)
        .database(&required("POSTGRES_DB")?))
}

pub async fn migrate(pool: &PgPool) -> Result<(), Box<dyn Error>> {
    let mut transaction: Transaction<'_, Postgres> = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock($1)").bind(MIGRATION_LOCK).execute(&mut *transaction).await?;
    sqlx::raw_sql(
        "CREATE TABLE IF NOT EXISTS alembic_version (version_num VARCHAR(32) NOT NULL, CONSTRAINT alembic_version_pkc PRIMARY KEY (version_num))",
    )
    .execute(&mut *transaction)
    .await?;
    let version: Option<String> = sqlx::query_scalar("SELECT version_num FROM alembic_version").fetch_optional(&mut *transaction).await?;
    let done = match &version {
        None => 0,
        Some(version) => MIGRATIONS
            .iter()
            .position(|(name, _)| name == version)
            .map(|index| index + 1)
            .ok_or_else(|| format!("The database has version {version}, which this API does not know. Start a newer API"))?,
    };
    for (name, sql) in MIGRATIONS.iter().skip(done) {
        tracing::info!("Running migration {name}");
        sqlx::raw_sql(sql).execute(&mut *transaction).await?;
    }
    if let Some((newest, _)) = MIGRATIONS.last().filter(|_| done < MIGRATIONS.len()) {
        sqlx::query("DELETE FROM alembic_version").execute(&mut *transaction).await?;
        sqlx::query("INSERT INTO alembic_version (version_num) VALUES ($1)").bind(newest).execute(&mut *transaction).await?;
    }
    for tree in Tree::ALL {
        sqlx::query(
            "INSERT INTO node (id, created_at, updated_at, name, type, content)
             SELECT gen_random_uuid(), now(), now(), $1, 'ROOT', '{}' WHERE NOT EXISTS (SELECT FROM node WHERE type = 'ROOT' AND name = $1)",
        )
        .bind(tree.as_str())
        .execute(&mut *transaction)
        .await?;
    }
    transaction.commit().await?;
    Ok(())
}

/// One field of every row, as the array that `unnest` takes.
pub fn column<'a, R, T>(rows: &'a [R], read: impl Fn(&'a R) -> T) -> Vec<T> {
    rows.iter().map(read).collect()
}

pub fn is_bad_data(error: &sqlx::Error) -> bool {
    match error {
        sqlx::Error::Database(error) => error.code().is_some_and(|code| code.starts_with("22") || code.starts_with("23")),
        sqlx::Error::ColumnDecode { .. } | sqlx::Error::Decode(_) | sqlx::Error::Encode(_) => true,
        _ => false,
    }
}
