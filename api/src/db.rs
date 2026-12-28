//! The connections to PostgreSQL, and its migrations.

use std::{env, error::Error, io, time::Duration};

use sqlx::{
    Connection, PgPool, Postgres, Transaction,
    postgres::{PgConnectOptions, PgPoolOptions},
};
use tokio::time;

use crate::rules::Tree;

/// In order. Never change one that already ran somewhere: add another one.
///
/// `alembic_version` has the last one that ran. Its name comes from the Python API, which made the first five.
const MIGRATIONS: [(&str, &str); 9] = [
    ("0001", include_str!("../migrations/0001_nodes_and_samples.sql")),
    ("0002", include_str!("../migrations/0002_command_log_and_clock_offset.sql")),
    ("0003", include_str!("../migrations/0003_device_session_and_telemetry_gap.sql")),
    ("0004", include_str!("../migrations/0004_event.sql")),
    ("0005", include_str!("../migrations/0005_event_system.sql")),
    ("0006", include_str!("../migrations/0006_event_device.sql")),
    ("0007", include_str!("../migrations/0007_users_and_device_keys.sql")),
    ("0008", include_str!("../migrations/0008_api_key.sql")),
    ("0009", include_str!("../migrations/0009_deletion.sql")),
];
/// Any number, as long as every API that starts on the same database uses the same one.
const MIGRATION_LOCK: i64 = 7_243_392_201;

/// Work in the background that takes longer waits for a connection that is dead. Storing the biggest batch takes a few seconds.
pub const GIVE_UP: Duration = Duration::from_secs(60);
/// How long a connection may take to show that it still works.
const CHECK: Duration = Duration::from_secs(3);

/// Three pools of connections to the same database.
pub struct Pools {
    /// For everything in the background: telemetry, the journal and the catalog.
    pub background: PgPool,
    /// For HTTP requests. Separate, so that slow requests cannot hold up telemetry.
    pub requests: PgPool,
    /// For measuring and deleting recorded data, one after the other.
    pub storage: PgPool,
}

/// Fails when the database cannot be reached, so the API does not start without it.
pub async fn connect() -> Result<Pools, Box<dyn Error>> {
    // When the network loses a connection, the database may not notice it for hours. Its transaction would keep the samples locked that
    // are sent again. Shorter than `GIVE_UP`, so that they are free by then.
    let options = connect_options()?.options([("idle_in_transaction_session_timeout", "30s")]);
    let background = pool_options().max_connections(5).connect_with(options.clone()).await?;
    let requests = pool_options()
        .max_connections(15)
        .acquire_timeout(Duration::from_secs(10))
        // The web client gives up after 10 seconds too.
        .connect_lazy_with(options.clone().options([("statement_timeout", "10s")]));
    let storage = pool_options().max_connections(1).connect_lazy_with(options.options([
        // Whoever waits for a lock holds up everyone who asks for it later, such as the recorder.
        ("lock_timeout", "500ms"),
        // The limit protects against a mistake, and a deletion is none.
        ("timescaledb.max_tuples_decompressed_per_dml_transaction", "0"),
        // Without it, a deletion can unpack samples that it does not delete.
        ("plan_cache_mode", "force_custom_plan"),
    ]));
    Ok(Pools { background, requests, storage })
}

/// sqlx checks connections when they are returned and when they are used again, but waits forever for the answer. A dead one would
/// stay in the pool, and hold up whoever gets it next.
fn pool_options() -> PgPoolOptions {
    PgPoolOptions::new()
        .test_before_acquire(false) // the next line does it
        .before_acquire(|connection, _| Box::pin(async move { limit(CHECK, connection.ping()).await.map(|()| true) }))
        .after_release(|connection, _| Box::pin(async move { limit(CHECK, connection.ping()).await.map(|()| true) }))
}

/// Stops waiting for a database that does not answer. When a connection breaks without a sign, such as when a server loses power,
/// a query on it would never end.
pub async fn limit<T>(limit: Duration, work: impl Future<Output = sqlx::Result<T>>) -> sqlx::Result<T> {
    let too_late = || io::Error::new(io::ErrorKind::TimedOut, format!("the database did not answer for {} seconds", limit.as_secs()));
    time::timeout(limit, work).await.unwrap_or_else(|_| Err(too_late().into()))
}

/// Uses DATABASE_URL when it is set, and the POSTGRES_* variables otherwise.
fn connect_options() -> Result<PgConnectOptions, Box<dyn Error>> {
    if let Some(url) = env::var("DATABASE_URL").ok().filter(|url| !url.is_empty()) {
        // The Python API needed the name of its driver in the address.
        return Ok(url.replacen("postgresql+psycopg://", "postgresql://", 1).parse()?);
    }
    let required = |name: &str| env::var(name).map_err(|_| format!("Set DATABASE_URL or {name}"));
    Ok(PgConnectOptions::new_without_pgpass()
        .host(&env::var("POSTGRES_HOST").unwrap_or_else(|_| "db".into()))
        .port(env::var("POSTGRES_PORT").map_or(Ok(5432), |port| port.parse())?)
        .username(&required("POSTGRES_USER")?)
        .password(&required("POSTGRES_PASSWORD")?)
        .database(&required("POSTGRES_DB")?))
}

/// Runs the migrations that this database does not have yet, and creates the top level of each tree. All of them succeed, or none.
pub async fn migrate(pool: &PgPool) -> Result<(), Box<dyn Error>> {
    let mut transaction: Transaction<'_, Postgres> = pool.begin().await?;
    // Two APIs that start at the same time wait for each other here.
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

/// Whether the database or the data itself is the problem. With bad data, trying again fails again.
pub fn is_bad_data(error: &sqlx::Error) -> bool {
    match error {
        // 22 is a value that cannot be stored, and 23 is a constraint, such as a key that already exists.
        sqlx::Error::Database(error) => error.code().is_some_and(|code| code.starts_with("22") || code.starts_with("23")),
        sqlx::Error::ColumnDecode { .. } | sqlx::Error::Decode(_) | sqlx::Error::Encode(_) => true,
        _ => false,
    }
}
