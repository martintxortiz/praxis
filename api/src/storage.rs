//! How much space the recorded data takes, and deleting it.
//!
//! Both look at every sample, which can take longer than a request may. So they run in the background, one chunk after the other. A
//! chunk has the samples of one day, and TimescaleDB compresses it once it is a day old. Recording goes on in the meantime.

use std::{
    collections::{BTreeMap, HashMap, HashSet},
    io, mem,
    sync::Mutex,
    time::{Duration, Instant},
};

use axum::{Extension, Json as JsonBody, extract::State, http::StatusCode};
use chrono::{DateTime, Utc};
use serde::Serialize;
use sqlx::{PgConnection, PgPool, QueryBuilder};
use tokio::{sync::Notify, time};

use crate::{
    App, Shared,
    auth::Login,
    db,
    http::{ApiResult, Path},
    lock,
    protocol::DeviceId,
    rules::Level,
};

/// Sizes from this long ago are still good enough to show.
const FRESH: Duration = Duration::from_secs(10);
/// The pause after the database refused something.
const RETRY: Duration = Duration::from_secs(2);
/// The pause while something else uses a chunk. Longer than `lock_timeout`, because recording may have to wait for each attempt.
const IN_USE: Duration = Duration::from_secs(10);
/// How often to look whether other transactions have ended.
const POLL: Duration = Duration::from_millis(50);
/// Work on one chunk that takes longer waits for a connection that is dead.
const GIVE_UP: Duration = Duration::from_secs(3600);
/// How much of a chunk is deleted at once: 100 MB. A device that sends the same samples again waits for that, so it is short.
const BLOCKS: i64 = 12_800;
/// Rewriting a chunk that has more left than this could take longer than recording may wait.
const MAX_REWRITE_BYTES: i64 = 100_000_000;

/// Recorded data to delete: everything, or what is about some devices and channels.
#[derive(sqlx::FromRow)]
pub struct Deletion {
    id: i64,
    everything: bool,
    devices: Vec<String>,
    channels: Vec<String>,
    requested_by: String,
    /// What was recorded after the request stays, because a connected device goes on. This is when, by the clock of the database.
    database_time: DateTime<Utc>,
    /// And by the clock of the API.
    pub api_time: DateTime<Utc>,
}

impl Deletion {
    pub fn covers(&self, device: Option<&str>, channel: &str) -> bool {
        self.everything
            || device.is_some_and(|device| self.devices.iter().any(|other| other == device))
            || self.channels.iter().any(|other| other == channel)
    }

    /// The conditions on samples. TimescaleDB only leaves the other batches compressed when each condition has a query of its own.
    fn filters(&self) -> Vec<Filter<'_>> {
        if self.everything {
            return vec![Filter::All];
        }
        let channels = (!self.channels.is_empty()).then_some(Filter::Channels(&self.channels));
        self.devices.iter().map(|device| Filter::Device(device)).chain(channels).collect()
    }

    /// For the event that says that it is done.
    fn describe(&self, app: &App) -> String {
        if self.everything {
            return "all recorded data".into();
        }
        let catalog = app.catalog.get();
        let mut parts: Vec<String> =
            self.devices.iter().map(|id| DeviceId::parse(id).map_or_else(|| id.clone(), |id| catalog.device_name(id))).collect();
        match self.channels.as_slice() {
            [] => {}
            [channel] => parts.push(channel.clone()),
            channels => parts.push(format!("{} channels", channels.len())),
        }
        format!("the recorded data of {}", parts.join(", "))
    }
}

#[derive(Clone, Copy)]
enum Filter<'a> {
    All,
    Device(&'a str),
    Channels(&'a [String]),
}

/// One day of samples.
#[derive(Clone, sqlx::FromRow)]
struct Chunk {
    /// With its schema, and quoted where needed.
    name: String,
    is_compressed: bool,
    range_start: DateTime<Utc>,
    range_end: DateTime<Utc>,
    /// On the disk, with its index.
    bytes: i64,
}

/// What one device has in one chunk.
#[derive(Clone, sqlx::FromRow)]
struct Share {
    device: String,
    samples: i64,
    /// Roughly how much space the samples take, compared to those of the other devices.
    weight: f64,
}

/// What was recorded about a device besides samples.
#[derive(Clone, Default, sqlx::FromRow)]
struct Records {
    device: String,
    events: i64,
    commands: i64,
    bytes: i64,
}

#[derive(Default)]
struct Usage {
    /// By name.
    chunks: HashMap<String, (Chunk, Vec<Share>)>,
    records: Vec<Records>,
    measured_at: Option<Instant>,
    /// Someone waits for new sizes.
    is_wanted: bool,
}

/// The last measured sizes. Only made when someone looks at them.
#[derive(Default)]
pub struct Storage {
    usage: Mutex<Usage>,
    wake: Notify,
}

impl Storage {
    /// Call this after a deletion was committed.
    pub fn wake(&self) {
        self.wake.notify_one();
    }
}

/// Everything recorded about one device, or by a program that is not a device.
#[derive(Serialize)]
struct Source {
    device: String,
    name: String,
    is_connected: bool,
    is_deleting: bool,
    /// An estimate, because the devices share the files of the database.
    bytes: i64,
    samples: i64,
    events: i64,
    commands: i64,
    /// The days with samples. The last one ends at `end`.
    start: Option<DateTime<Utc>>,
    end: Option<DateTime<Utc>>,
}

#[derive(Serialize)]
pub struct StoredData {
    /// From big to small. None until they are measured for the first time.
    sources: Option<Vec<Source>>,
    /// True while the sizes still change, because Praxis measures or deletes. Ask again.
    is_busy: bool,
}

/// How much space each source of data takes. Starts to measure when the last sizes are too old, and does not wait for it.
pub async fn list_sources(State(app): State<Shared>) -> ApiResult<JsonBody<StoredData>> {
    // Before the sizes. A deletion that ends in between is still shown, and the next answer is right.
    let deletions: Vec<Deletion> = sqlx::query_as("SELECT * FROM deletion").fetch_all(&app.pools.requests).await?;
    let connected: HashSet<String> =
        lock(&app.hub).devices().into_iter().filter(|(_, is_connected)| *is_connected).map(|(device, _)| device.to_string()).collect();
    let catalog = app.catalog.get();

    let mut usage = lock(&app.storage.usage);
    if usage.measured_at.is_none_or(|at| at.elapsed() >= FRESH) && !usage.is_wanted {
        usage.is_wanted = true;
        app.storage.wake();
    }
    let is_busy = usage.is_wanted || !deletions.is_empty();
    if usage.measured_at.is_none() {
        return Ok(JsonBody(StoredData { sources: None, is_busy }));
    }
    let mut sources: BTreeMap<&str, Source> = BTreeMap::new();
    let new = |device: &str| Source {
        name: DeviceId::parse(device).map_or_else(|| device.to_owned(), |id| catalog.device_name(id)),
        is_connected: connected.contains(device),
        is_deleting: deletions.iter().any(|deletion| deletion.covers(Some(device), "")),
        device: device.to_owned(),
        bytes: 0,
        samples: 0,
        events: 0,
        commands: 0,
        start: None,
        end: None,
    };
    for (chunk, shares) in usage.chunks.values() {
        let weight: f64 = shares.iter().map(|share| share.weight).sum();
        // The weight of samples that are not compressed is their size. The rest of the file is free, and new samples use it.
        let scale = if chunk.is_compressed { chunk.bytes as f64 / weight } else { (chunk.bytes as f64 / weight).min(1.0) };
        for share in shares {
            let source = sources.entry(&share.device).or_insert_with(|| new(&share.device));
            source.bytes += (share.weight * scale) as i64;
            source.samples += share.samples;
            source.start = Some(source.start.map_or(chunk.range_start, |start| start.min(chunk.range_start)));
            source.end = source.end.max(Some(chunk.range_end));
        }
    }
    for records in &usage.records {
        let source = sources.entry(&records.device).or_insert_with(|| new(&records.device));
        source.bytes += records.bytes;
        source.events = records.events;
        source.commands = records.commands;
    }
    let mut sources: Vec<Source> = sources.into_values().collect();
    sources.sort_by_key(|source| std::cmp::Reverse(source.bytes));
    Ok(JsonBody(StoredData { sources: Some(sources), is_busy }))
}

/// Deletes everything that was recorded about a device until now. Answers before it is done.
pub async fn delete_source(
    State(app): State<Shared>,
    Extension(login): Extension<Login>,
    Path(device): Path<String>,
) -> ApiResult<StatusCode> {
    request(&mut *app.pools.requests.acquire().await?, &login.user, false, &[device], &[]).await?;
    app.storage.wake();
    Ok(StatusCode::ACCEPTED)
}

/// Deletes everything that was recorded until now. The trees stay. Answers before it is done.
pub async fn delete_everything(State(app): State<Shared>, Extension(login): Extension<Login>) -> ApiResult<StatusCode> {
    request(&mut *app.pools.requests.acquire().await?, &login.user, true, &[], &[]).await?;
    app.storage.wake();
    Ok(StatusCode::ACCEPTED)
}

/// Adds a deletion. Commit it, and call `Storage::wake`.
pub async fn request(
    connection: &mut PgConnection,
    user: &str,
    everything: bool,
    devices: &[String],
    channels: &[String],
) -> sqlx::Result<()> {
    sqlx::query("INSERT INTO deletion (everything, devices, channels, requested_by, api_time) VALUES ($1, $2, $3, $4, $5)")
        .bind(everything)
        .bind(devices)
        .bind(channels)
        .bind(user)
        .bind(Utc::now())
        .execute(connection)
        .await?;
    Ok(())
}

/// Measures and deletes until the API stops. Continues with what an earlier run of the API did not finish.
pub async fn run(app: Shared) {
    loop {
        match work(&app).await {
            Ok(()) => app.storage.wake.notified().await,
            Err(error) => {
                tracing::error!("Could not measure or delete recorded data, trying again: {error}");
                time::sleep(RETRY).await;
            }
        }
    }
}

/// Returns once there is nothing left to do.
async fn work(app: &App) -> sqlx::Result<()> {
    loop {
        if lock(&app.storage.usage).is_wanted {
            measure(app).await?;
            let mut usage = lock(&app.storage.usage);
            (usage.is_wanted, usage.measured_at) = (false, Some(Instant::now()));
        }
        let next = sqlx::query_as("SELECT * FROM deletion ORDER BY id LIMIT 1").fetch_optional(&app.pools.storage).await?;
        let Some(deletion) = next else { return Ok(()) };
        delete(app, &deletion).await?;
    }
}

async fn find_chunks(pool: &PgPool, name: Option<&str>) -> sqlx::Result<Vec<Chunk>> {
    sqlx::query_as(
        "SELECT * FROM (
             SELECT format('%I.%I', chunk_schema, chunk_name) AS name, is_compressed, range_start, range_end, total_bytes AS bytes
             FROM timescaledb_information.chunks JOIN chunks_detailed_size('sample') USING (chunk_schema, chunk_name)
             WHERE hypertable_name = 'sample'
         ) AS chunk WHERE $1::text IS NULL OR name = $1 ORDER BY range_start",
    )
    .bind(name)
    .fetch_all(pool)
    .await
}

/// Measures every chunk that may have changed since the last time.
async fn measure(app: &App) -> sqlx::Result<()> {
    let chunks = find_chunks(&app.pools.storage, None).await?;
    let names: HashSet<&str> = chunks.iter().map(|chunk| chunk.name.as_str()).collect();
    lock(&app.storage.usage).chunks.retain(|name, _| names.contains(name.as_str()));
    for chunk in chunks {
        // Late samples make a compressed chunk bigger. A chunk that is not compressed has free space, so its size tells nothing.
        let is_known = |(known, _): &(Chunk, _)| known.is_compressed && chunk.is_compressed && known.bytes == chunk.bytes;
        if lock(&app.storage.usage).chunks.get(&chunk.name).is_some_and(is_known) {
            continue;
        }
        let shares = db::limit(GIVE_UP, measure_chunk(&app.pools.storage, &chunk)).await?;
        lock(&app.storage.usage).chunks.insert(chunk.name.clone(), (chunk, shares));
    }
    measure_records(app).await
}

async fn measure_chunk(pool: &PgPool, chunk: &Chunk) -> sqlx::Result<Vec<Share>> {
    // Counting is several times faster, and compressed samples have no size of their own.
    // Otherwise it is the row, and its entry in the index: the channel, the time, and about 22 bytes around them. 4 more point to the row.
    let weight = if chunk.is_compressed { "count(*)" } else { "sum(pg_column_size(sample) + 4 + pg_column_size(channel) + 30)" };
    let sql = format!("SELECT device, count(*) AS samples, ({weight})::float8 AS weight FROM {} AS sample GROUP BY device", chunk.name);
    sqlx::query_as(&sql).fetch_all(pool).await
}

/// Active events are left out, because they stay until their cause is gone.
async fn measure_records(app: &App) -> sqlx::Result<()> {
    let records = sqlx::query_as(
        "SELECT device, count(*) FILTER (WHERE kind = 'event') AS events, count(*) FILTER (WHERE kind = 'command') AS commands,
             sum(bytes)::int8 AS bytes
         FROM (
             SELECT device, 'event' AS kind, pg_column_size(event) AS bytes FROM event WHERE device IS NOT NULL AND ended_at IS NOT NULL
             UNION ALL SELECT device, 'command', pg_column_size(command_log) FROM command_log
             UNION ALL SELECT device, 'gap', pg_column_size(telemetry_gap) FROM telemetry_gap
         ) AS record GROUP BY device",
    );
    let records = db::limit(GIVE_UP, records.fetch_all(&app.pools.storage)).await?;
    lock(&app.storage.usage).records = records;
    Ok(())
}

/// Can be repeated from the start after an error.
async fn delete(app: &App, deletion: &Deletion) -> sqlx::Result<()> {
    let what = deletion.describe(app);
    tracing::info!("Deleting {what}, because {} asked for it", deletion.requested_by);
    lock(&app.hub).forget_values(|device, channel| deletion.covers(Some(&device.to_string()), channel.as_str()));
    delete_records(app, deletion).await?;
    // Batches that were being stored at the time of the request. Their samples are from before it.
    while has_earlier(&app.pools.storage, deletion.database_time, true).await? {
        time::sleep(POLL).await;
    }

    // With whether something was deleted from it before it was in use.
    let mut chunks: Vec<(String, bool)> =
        find_chunks(&app.pools.storage, None).await?.into_iter().map(|chunk| (chunk.name, false)).collect();
    while !chunks.is_empty() {
        for (name, mut has_deleted) in mem::take(&mut chunks) {
            match db::limit(GIVE_UP, delete_from_chunk(app, deletion, &name, &mut has_deleted)).await {
                // Such as during a backup, which reads every chunk until it is done.
                Err(error) if is_in_use(&error) => {
                    tracing::info!("Something else uses {name}, trying again later: {error}");
                    chunks.push((name, has_deleted));
                }
                result => result?,
            }
        }
        if !chunks.is_empty() {
            time::sleep(IN_USE).await;
        }
    }
    measure_records(app).await?;
    sqlx::query("DELETE FROM deletion WHERE id = $1").bind(deletion.id).execute(&app.pools.storage).await?;
    lock(&app.events).add(None, Level::Info, format!("{} deleted {what}", deletion.requested_by));
    Ok(())
}

/// Deletes events, commands and the rest that is not a sample.
///
/// Keeps `device_session`: without the last frame of a device, Praxis would report all of its earlier ones as missing. Also keeps the
/// newest `clock_offset` of each device, because the API only records a new one when it changes.
async fn delete_records(app: &App, deletion: &Deletion) -> sqlx::Result<()> {
    let active = lock(&app.events).forget(deletion);
    // What happened before may not be written yet.
    if !app.journal.flush(db::GIVE_UP).await {
        return Err(io::Error::other("the journal did not finish").into());
    }
    let mut transaction = app.pools.storage.begin().await?;
    let about = |sql| sqlx::query(sql).bind(deletion.everything).bind(&deletion.devices);
    about("DELETE FROM event WHERE ($1 OR device = ANY($2) OR key = ANY($3)) AND started_at <= $4 AND id <> ALL($5)")
        .bind(&deletion.channels)
        .bind(deletion.api_time)
        .bind(active)
        .execute(&mut *transaction)
        .await?;
    about("DELETE FROM command_log WHERE ($1 OR device = ANY($2) OR key = ANY($3)) AND sent_at <= $4")
        .bind(&deletion.channels)
        .bind(deletion.api_time)
        .execute(&mut *transaction)
        .await?;
    about("DELETE FROM telemetry_gap WHERE ($1 OR device = ANY($2)) AND found_at <= $3")
        .bind(deletion.database_time)
        .execute(&mut *transaction)
        .await?;
    about(
        "DELETE FROM clock_offset AS old WHERE ($1 OR device = ANY($2)) AND measured_at <= $3
             AND EXISTS (SELECT FROM clock_offset AS newer WHERE newer.device = old.device AND newer.measured_at > old.measured_at)",
    )
    .bind(deletion.api_time)
    .execute(&mut *transaction)
    .await?;
    transaction.commit().await
}

/// Whether a transaction from before this moment still runs, in any database of the server. A backup only reads, and can take long.
async fn has_earlier(pool: &PgPool, moment: DateTime<Utc>, is_writing: bool) -> sqlx::Result<bool> {
    sqlx::query_scalar(
        "SELECT EXISTS (SELECT FROM pg_stat_activity WHERE pid <> pg_backend_pid() AND xact_start <= $1 AND (
             backend_xid IS NOT NULL OR backend_xmin IS NOT NULL AND NOT $2))",
    )
    .bind(moment)
    .bind(is_writing)
    .fetch_one(pool)
    .await
}

/// Waits for everyone who may still see deleted samples, because PostgreSQL keeps those. It also counts writers of other databases.
/// Requests take up to 10 seconds. When something takes longer, this goes on without waiting for it.
async fn wait_for_readers(pool: &PgPool) -> sqlx::Result<()> {
    let now = sqlx::query_scalar("SELECT now()").fetch_one(pool).await?;
    for _ in 0..200 {
        if !has_earlier(pool, now, false).await? {
            break;
        }
        time::sleep(POLL).await;
    }
    Ok(())
}

/// Whether trying again later helps: a lock or a statement took longer than allowed, or two transactions were in each other's way.
fn is_in_use(error: &sqlx::Error) -> bool {
    let sqlx::Error::Database(error) = error else { return false };
    error.code().is_some_and(|code| ["55P03", "57014", "40001", "40P01"].contains(&&*code))
}

/// Deletes samples from a chunk, returns the space to the disk, and measures the chunk again.
async fn delete_from_chunk(app: &App, deletion: &Deletion, name: &str, has_deleted: &mut bool) -> sqlx::Result<()> {
    let pool = &app.pools.storage;
    let chunk = loop {
        let Some(chunk) = find_chunks(pool, Some(name)).await?.pop() else { return Ok(()) };
        let mut rows = 0;
        for filter in deletion.filters() {
            rows += if chunk.is_compressed {
                delete_compressed(pool, name, filter, deletion.database_time).await?
            } else {
                delete_plain(pool, name, filter, deletion.database_time).await?
            };
        }
        // Looks again, because TimescaleDB may have compressed the chunk in between.
        if rows == 0 {
            break chunk;
        }
        *has_deleted = true;
    };
    if !*has_deleted {
        return Ok(());
    }
    if drop_if_empty(pool, &chunk).await? {
        lock(&app.storage.usage).chunks.remove(name);
        return Ok(());
    }
    if chunk.is_compressed {
        // Compresses the samples again that were unpacked for the deletion. Then only a device that sends samples of that day has to
        // wait until the chunk is rewritten.
        sqlx::query("SELECT compress_chunk($1::text::regclass)").bind(name).execute(pool).await?;
        wait_for_readers(pool).await?;
        sqlx::query(&format!("VACUUM FULL {name}")).execute(pool).await?;
    } else {
        wait_for_readers(pool).await?;
        // Nobody waits for this. New samples use the free space.
        sqlx::query(&format!("VACUUM {name}")).execute(pool).await?;
    }
    let shares = measure_chunk(pool, &chunk).await?;
    if !chunk.is_compressed {
        let left = shares.iter().map(|share| share.weight).sum::<f64>() as i64;
        if left < MAX_REWRITE_BYTES {
            rewrite_soon(pool, name).await?;
        }
    }
    let Some(chunk) = find_chunks(pool, Some(name)).await?.pop() else { return Ok(()) };
    lock(&app.storage.usage).chunks.insert(name.to_owned(), (chunk, shares));
    Ok(())
}

fn delete_query<'a>(name: &str, filter: Filter<'a>) -> QueryBuilder<'a, sqlx::Postgres> {
    let mut query = QueryBuilder::new(format!("DELETE FROM {name} WHERE "));
    match filter {
        Filter::All => query.push("true"),
        Filter::Device(device) => query.push("device = ").push_bind(device),
        Filter::Channels(channels) => query.push("channel = ANY(").push_bind(channels).push(")"),
    };
    query
}

/// Deletes whole batches without unpacking them. Those that also have samples of another device are unpacked.
async fn delete_compressed(pool: &PgPool, name: &str, filter: Filter<'_>, until: DateTime<Utc>) -> sqlx::Result<u64> {
    let mut transaction = pool.begin().await?;
    // Both queries see the same samples, so one that arrives in between is not deleted.
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ").execute(&mut *transaction).await?;
    let has_newer: bool = sqlx::query_scalar(&format!("SELECT EXISTS (SELECT FROM {name} WHERE received > $1)"))
        .bind(until)
        .fetch_one(&mut *transaction)
        .await?;
    let mut query = delete_query(name, filter);
    // This condition unpacks every batch of the device.
    if has_newer {
        query.push(" AND received <= ").push_bind(until);
    }
    let deleted = query.build().execute(&mut *transaction).await?;
    transaction.commit().await?;
    Ok(deleted.rows_affected())
}

/// Deletes one part of the file after the other.
async fn delete_plain(pool: &PgPool, name: &str, filter: Filter<'_>, until: DateTime<Utc>) -> sqlx::Result<u64> {
    let blocks: i64 = sqlx::query_scalar("SELECT pg_relation_size($1::text::regclass) / current_setting('block_size')::int8")
        .bind(name)
        .fetch_one(pool)
        .await?;
    let mut rows = 0;
    let mut start = 0;
    while start < blocks {
        let end = start + BLOCKS;
        let mut query = delete_query(name, filter);
        query.push(" AND received <= ").push_bind(until);
        query.push(format!(" AND ctid >= '({start},0)' AND ctid < '({end},0)'"));
        rows += query.build().execute(pool).await?.rows_affected();
        start = end;
    }
    Ok(rows)
}

/// Removes the files of a chunk that has no samples left. Recording waits for this, so it takes a second at most.
async fn drop_if_empty(pool: &PgPool, chunk: &Chunk) -> sqlx::Result<bool> {
    let is_used = format!("SELECT EXISTS (SELECT FROM {})", chunk.name);
    if sqlx::query_scalar(&is_used).fetch_one(pool).await? {
        return Ok(false);
    }
    let mut transaction = pool.begin().await?;
    sqlx::query("SET LOCAL statement_timeout = '1s'").execute(&mut *transaction).await?;
    sqlx::query(&format!("LOCK TABLE {} IN ACCESS EXCLUSIVE MODE", chunk.name)).execute(&mut *transaction).await?;
    // A sample may have arrived before the lock.
    if sqlx::query_scalar(&is_used).fetch_one(&mut *transaction).await? {
        return Ok(false);
    }
    sqlx::query("SELECT drop_chunks('sample', older_than => $1::timestamptz, newer_than => $2::timestamptz)")
        .bind(chunk.range_end)
        .bind(chunk.range_start)
        .execute(&mut *transaction)
        .await?;
    transaction.commit().await?;
    Ok(true)
}

/// Returns the space of a chunk that may still be recorded to. Recording waits for this, so it stops after a second. Then the space
/// stays free for new samples, until TimescaleDB compresses the chunk after a day.
async fn rewrite_soon(pool: &PgPool, name: &str) -> sqlx::Result<()> {
    let mut connection = pool.acquire().await?;
    sqlx::query("SET statement_timeout = '1s'").execute(&mut *connection).await?;
    let rewritten = sqlx::query(&format!("VACUUM FULL {name}")).execute(&mut *connection).await;
    sqlx::query("RESET statement_timeout").execute(&mut *connection).await?;
    match rewritten {
        Err(sqlx::Error::Database(error)) if error.code().is_some_and(|code| code == "57014") => Ok(()), // it took too long
        rewritten => rewritten.map(|_| ()),
    }
}
