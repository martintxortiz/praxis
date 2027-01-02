use std::{
    collections::{HashMap, HashSet},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicUsize, Ordering},
    },
    time::{Duration, Instant},
};

use chrono::{DateTime, Utc};
use sqlx::{Connection, PgConnection, PgPool, Postgres, Transaction};
use tokio::time;

mod queue;
use queue::{Batch, Message, Queue, Queued};

use crate::{
    App, Shared, db,
    events::Event,
    hub::{self, DeviceLink},
    journal, lock, nodes,
    protocol::{ChannelDefinition, ChannelKey, Commands, DeviceId, Frame, Value, sample_time},
    rules::{DataType, Level},
    tree,
};

const RETRY: Duration = Duration::from_secs(1);
const STUCK: Duration = Duration::from_secs(5);
const MAX_CACHED_CHANNELS: usize = 65_536;
const MAX_CACHED_DEVICES: usize = 16_384;
// Discards of one device with less time than this between them share one warning.
const EPISODE_GAP: Duration = Duration::from_secs(60);

#[derive(Default)]
struct Status {
    has_failed: bool,
    storing_since: Option<Instant>,
}

#[derive(Default)]
pub struct Recorder {
    queue: Queue,
    queued_samples: AtomicUsize,
    status: Mutex<Status>,
    has_smaller_tree: AtomicBool,
    is_unreachable: AtomicBool,
}

impl Recorder {
    pub fn is_storing(&self) -> bool {
        let status = lock(&self.status);
        !self.is_unreachable.load(Ordering::Relaxed)
            && !status.has_failed
            && status.storing_since.is_none_or(|since| since.elapsed() < STUCK)
    }

    // Without telemetry no write can fail, so an idle API has to ask whether the database is there.
    // Under load only the writes decide, or a slow answer here would raise a false alert.
    pub async fn check_database(&self, pool: &PgPool) {
        if self.queued_samples() > 0 && !self.is_unreachable.load(Ordering::Relaxed) {
            return;
        }
        let answer = db::limit(STUCK, sqlx::query("SELECT 1").execute(pool)).await;
        self.is_unreachable.store(answer.is_err(), Ordering::Relaxed);
    }

    pub fn queued_samples(&self) -> usize {
        self.queued_samples.load(Ordering::Relaxed)
    }

    pub fn forget_tree(&self) {
        self.has_smaller_tree.store(true, Ordering::Relaxed);
    }

    pub fn add_commands(&self, link: &Arc<DeviceLink>, commands: Commands) -> std::io::Result<()> {
        self.queue.push(link, Message::Commands(commands))
    }

    pub fn add(&self, link: &Arc<DeviceLink>, frame: Frame) -> std::io::Result<()> {
        let samples = frame.samples();
        self.queued_samples.fetch_add(samples, Ordering::Relaxed);
        if let Err(error) = self.queue.push(link, Message::Frame(frame)) {
            self.queued_samples.fetch_sub(samples, Ordering::Relaxed);
            return Err(error);
        }
        Ok(())
    }
}

struct Progress {
    seq: i64,
    complete: i64,
    time: Option<DateTime<Utc>>,
    is_new: bool,
}

struct Gap {
    device: DeviceId,
    session: String,
    first_seq: i64,
    frames: i64,
    conflicting_samples: Option<i64>,
    refused: usize,
    after: Option<DateTime<Utc>>,
    before: DateTime<Utc>,
}

// A clock that steps back collides with stored samples in many transactions.
#[derive(Clone)]
struct Episode {
    warning: Event,
    samples: i64,
    last: Instant,
}

type Episodes = HashMap<DeviceId, Episode>;

struct Stored {
    has_changed_tree: bool,
    notices: Vec<Event>,
}

struct Worker<'a> {
    app: &'a App,
    channels: HashSet<ChannelKey>,
    untyped_channels: HashSet<ChannelKey>,
    devices: HashSet<DeviceId>,
    episodes: Episodes,
}

pub async fn run(app: Shared) {
    let mut pending = None;
    let mut worker =
        Worker { app: &app, channels: HashSet::new(), untyped_channels: HashSet::new(), devices: HashSet::new(), episodes: HashMap::new() };
    loop {
        let Batch { messages: batch, samples, distant } = app.recorder.queue.next_batch(&mut pending, &app.recorder.queued_samples).await;
        let mut has_duplicates = false;
        let stored = loop {
            lock(&app.recorder.status).storing_since = Some(Instant::now());
            match db::limit(db::GIVE_UP, worker.store(&batch, has_duplicates, distant)).await {
                Ok(stored) => break stored,
                // TimescaleDB can reach the decompression limit before it checks uniqueness.
                Err(sqlx::Error::Database(error))
                    if !has_duplicates && (error.is_unique_violation() || error.code().as_deref() == Some("53400")) =>
                {
                    has_duplicates = true
                }
                Err(error) => {
                    lock(&app.recorder.status).has_failed = true;
                    tracing::error!("Could not store {samples} samples, trying again: {error}");
                    time::sleep(RETRY).await;
                }
            }
        };
        if stored.has_changed_tree || app.catalog.is_stale() {
            app.catalog.refresh().await;
            app.tree_changed.send_replace(());
        }
        *lock(&app.recorder.status) = Status::default();
        app.recorder.queued_samples.fetch_sub(samples, Ordering::Relaxed);

        for event in stored.notices {
            lock(&app.events).publish(event);
        }
        for queued in batch {
            if let Message::Frame(frame) = queued.message {
                let stored = hub::Stored { seq: frame.seq, journal_position: frame.journal_position };
                queued.link.stored.send_replace(Some(stored));
            }
        }
    }
}

// The first discard of an episode creates the warning. Each later one returns the same warning with the new total.
fn warn_of_discards(episodes: &mut Episodes, discards: Vec<(DeviceId, String, i64)>, now: Instant) -> Vec<Event> {
    episodes.retain(|_, episode| now.duration_since(episode.last) < EPISODE_GAP);
    let mut warnings = Vec::new();
    for (device, name, samples) in discards {
        let new = || Episode { warning: Event::notice(Some(device), Level::Warning, String::new()), samples: 0, last: now };
        let episode = episodes.entry(device).or_insert_with(new);
        episode.samples = episode.samples.saturating_add(samples);
        episode.last = now;
        let total = episode.samples;
        let word = if total == 1 { "sample" } else { "samples" };
        episode.warning.text = format!("Praxis discarded {total} {word} from {name} because the channel already had a value at that time");
        episode.warning.ended_at = Some(Utc::now());
        tracing::warn!("{}", episode.warning.text);
        warnings.push(episode.warning.clone());
    }
    warnings
}

fn notices(app: &App, gaps: Vec<Gap>, episodes: &mut Episodes) -> Vec<Event> {
    let mut notices = Vec::new();
    let mut missing: HashMap<DeviceId, i64> = HashMap::new();
    let mut conflicts: HashMap<DeviceId, i64> = HashMap::new();
    let mut refused: HashMap<DeviceId, usize> = HashMap::new();
    for gap in gaps {
        if let Some(samples) = gap.conflicting_samples {
            if gap.refused > 0 {
                *refused.entry(gap.device).or_default() += gap.refused;
            }
            if samples > gap.refused as i64 {
                *conflicts.entry(gap.device).or_default() += samples - gap.refused as i64;
            }
            continue;
        }
        let after = gap.after.map_or_else(|| "the start".into(), |time| time.to_string());
        tracing::warn!("Device {}: {} frames are missing between {after} and {}", gap.device, gap.frames, gap.before);
        let frames = missing.entry(gap.device).or_default();
        *frames = frames.saturating_add(gap.frames);
    }
    for (device, frames) in missing {
        let name = app.catalog.get().device_name(device);
        let word = if frames == 1 { "frame" } else { "frames" };
        notices.push(Event::notice(Some(device), Level::Warning, format!("{frames} {word} of {name} did not arrive")));
    }
    for (device, samples) in refused {
        let name = app.catalog.get().device_name(device);
        let word = if samples == 1 { "sample" } else { "samples" };
        let text = format!("Praxis refused {samples} {word} from {name} because the channel owner or value type did not match");
        notices.push(Event::notice(Some(device), Level::Warning, text));
    }
    let discards = conflicts.into_iter().map(|(device, samples)| (device, app.catalog.get().device_name(device), samples)).collect();
    notices.extend(warn_of_discards(episodes, discards, Instant::now()));
    notices
}

impl Worker<'_> {
    async fn store(&mut self, batch: &[Queued], has_duplicates: bool, distant: bool) -> sqlx::Result<Stored> {
        // These sets only avoid redundant tree updates. A cache miss checks the database again.
        let changed = self.app.recorder.has_smaller_tree.swap(false, Ordering::Relaxed);
        if changed || self.channels.len() + self.untyped_channels.len() > MAX_CACHED_CHANNELS {
            self.channels = HashSet::new();
            self.untyped_channels = HashSet::new();
        }
        if changed || self.devices.len() > MAX_CACHED_DEVICES {
            self.devices = HashSet::new();
        }
        let mut frames: Vec<(&DeviceLink, &Frame)> = batch
            .iter()
            .filter_map(|queued| match &queued.message {
                Message::Frame(frame) => Some((&*queued.link, frame)),
                Message::Commands(_) => None,
            })
            .collect();

        let mut channels: HashMap<&ChannelKey, DeviceId> = HashMap::new();
        let mut definitions: HashMap<&ChannelKey, &ChannelDefinition> = HashMap::new();
        let mut types: HashMap<&ChannelKey, DataType> = HashMap::new();
        for (link, frame) in &frames {
            for (key, definition) in &frame.channels {
                channels.insert(key, link.device);
                definitions.insert(key, definition);
            }
            for (key, values) in &frame.values {
                if self.channels.contains(key) && !channels.contains_key(key) {
                    continue;
                }
                let guess = values.iter().find_map(Value::guess_type);
                if guess.is_none() && self.untyped_channels.contains(key) && !channels.contains_key(key) {
                    continue;
                }
                channels.entry(key).or_insert(link.device);
                if let Some(guess) = guess {
                    types.entry(key).or_insert(guess);
                }
            }
        }
        types.extend(definitions.iter().filter_map(|(key, definition)| Some((*key, definition.data_type?))));
        let devices: HashSet<DeviceId> = batch.iter().map(|queued| queued.link.device).filter(|id| !self.devices.contains(id)).collect();

        let mut transaction = self.app.pools.background.begin().await?;
        let mut has_changed_tree = false;
        let mut added_devices = false;
        let mut updated_channels = false;
        if !channels.is_empty() || batch.iter().any(|queued| matches!(queued.message, Message::Commands(_))) {
            nodes::lock_channels(&mut transaction).await?;
        }
        if !devices.is_empty() {
            let mut savepoint = transaction.begin().await?;
            let change = tree::add_devices(&mut savepoint, &devices).await;
            let (changed, saved) = settle(savepoint, change).await?;
            has_changed_tree |= changed;
            added_devices = saved;
        }
        if !channels.is_empty() {
            let mut savepoint = transaction.begin().await?;
            let change = tree::update_channels(&mut savepoint, &channels, &definitions, &types).await;
            let (changed, saved) = settle(savepoint, change).await?;
            has_changed_tree |= changed;
            updated_channels = saved;
        }
        for queued in batch {
            if let Message::Commands(commands) = &queued.message {
                let mut savepoint = transaction.begin().await?;
                let change = tree::update_commands(&mut savepoint, queued.link.device, commands).await;
                let (changed, _) = settle(savepoint, change).await?;
                has_changed_tree |= changed;
            }
        }
        // A replay of a committed session needs no sample lookup. A gap may still be filled by
        // a delayed frame, so only skip a prefix known to be complete.
        let progress = load_progress(&mut transaction, &frames).await?;
        frames.retain(|(link, frame)| {
            !frame.replay || progress.get(&(link.device, link.session.as_str())).is_none_or(|last| frame.seq > last.complete)
        });
        if has_duplicates {
            sqlx::query("SET LOCAL timescaledb.max_tuples_decompressed_per_dml_transaction = 0").execute(&mut *transaction).await?;
        }
        // Sparse history must not create one table per day for decades. Even a read at startup
        // then exhausts the server lock table. Change only new, distant chunks in this transaction.
        let original = if distant && !frames.is_empty() {
            let micros: i64 = sqlx::query_scalar(
                "SELECT (extract(epoch FROM time_interval) * 1000000)::bigint FROM timescaledb_information.dimensions
                 WHERE hypertable_schema = current_schema() AND hypertable_name = 'sample' AND column_name = 'time'",
            )
            .fetch_one(&mut *transaction)
            .await?;
            sqlx::query("SELECT set_chunk_time_interval('sample', interval '90 days')").execute(&mut *transaction).await?;
            Some(micros)
        } else {
            None
        };
        let conflicts = if has_duplicates {
            insert_new_samples(&mut transaction, &frames).await?
        } else {
            copy_samples(&mut transaction, &frames).await?;
            Vec::new()
        };
        if let Some(micros) = original {
            sqlx::query("SELECT set_chunk_time_interval('sample', $1::bigint)").bind(micros).execute(&mut *transaction).await?;
        }
        let gaps = find_gaps(&mut transaction, &frames, &conflicts, progress).await?;
        // The loss report and its warning must survive a kill between commit and acknowledgement.
        // A failed transaction must not change the totals, so they change after the commit.
        let mut episodes = self.episodes.clone();
        let notices = notices(self.app, gaps, &mut episodes);
        if !notices.is_empty() {
            journal::insert_events(&mut transaction, &notices.iter().collect::<Vec<_>>()).await?;
        }
        transaction.commit().await?;

        self.episodes = episodes;
        if updated_channels {
            for key in channels.into_keys() {
                if types.contains_key(key) {
                    self.untyped_channels.remove(key);
                    self.channels.insert(key.clone());
                } else {
                    self.untyped_channels.insert(key.clone());
                }
            }
        }
        if added_devices {
            self.devices.extend(devices);
        }
        Ok(Stored { has_changed_tree, notices })
    }
}

async fn settle(savepoint: Transaction<'_, Postgres>, change: sqlx::Result<bool>) -> sqlx::Result<(bool, bool)> {
    match change {
        Err(error) if db::is_bad_data(&error) => {
            tracing::error!("Could not update the tree. The samples are stored without it: {error}");
            savepoint.rollback().await?;
            Ok((false, false))
        }
        change => {
            let has_changed = change?;
            savepoint.commit().await?;
            Ok((has_changed, true))
        }
    }
}

async fn copy_samples(connection: &mut PgConnection, frames: &[(&DeviceLink, &Frame)]) -> sqlx::Result<()> {
    if frames.iter().all(|(_, frame)| frame.values.is_empty()) {
        return Ok(());
    }
    let mut copy = connection.copy_in_raw("COPY sample (time, channel, value, text, device) FROM STDIN (FORMAT BINARY)").await?;
    copy.send(encode_samples(frames)).await?;
    copy.finish().await?;
    Ok(())
}

fn encode_samples(frames: &[(&DeviceLink, &Frame)]) -> Vec<u8> {
    const EPOCH: i64 = 946_684_800_000_000;
    const COLUMNS: i16 = 5;
    const NULL: i32 = -1;

    fn put(buffer: &mut Vec<u8>, column: Option<&[u8]>) {
        let length = column.map_or(NULL, |bytes| i32::try_from(bytes.len()).unwrap_or(i32::MAX));
        buffer.extend_from_slice(&length.to_be_bytes());
        buffer.extend_from_slice(column.unwrap_or_default());
    }

    let samples: usize = frames.iter().map(|(_, frame)| frame.samples()).sum();
    let mut buffer = Vec::with_capacity(32 + samples * 80);
    buffer.extend_from_slice(b"PGCOPY\n\xff\r\n\0");
    buffer.extend_from_slice(&[0; 8]);
    for (link, frame) in frames {
        let device = link.device.to_string();
        for (key, values) in &frame.values {
            for (time, value) in frame.times.iter().zip(values) {
                buffer.extend_from_slice(&COLUMNS.to_be_bytes());
                put(&mut buffer, Some(&(time / 1000 - EPOCH).to_be_bytes()));
                put(&mut buffer, Some(key.as_str().as_bytes()));
                put(&mut buffer, value.number().map(f64::to_be_bytes).as_ref().map(<[u8; 8]>::as_slice));
                put(&mut buffer, value.text().map(str::as_bytes));
                put(&mut buffer, Some(device.as_bytes()));
            }
        }
    }
    buffer.extend_from_slice(&(-1_i16).to_be_bytes());
    buffer
}

async fn insert_new_samples(connection: &mut PgConnection, frames: &[(&DeviceLink, &Frame)]) -> sqlx::Result<Vec<usize>> {
    let capacity: usize = frames.iter().map(|(_, frame)| frame.samples()).sum();
    let device_ids: Vec<String> = frames.iter().map(|(link, _)| link.device.to_string()).collect();
    let mut times = Vec::with_capacity(capacity);
    let mut channels = Vec::with_capacity(capacity);
    let mut values = Vec::with_capacity(capacity);
    let mut texts = Vec::with_capacity(capacity);
    let mut devices = Vec::with_capacity(capacity);
    let mut anonymous_days = HashSet::new();
    for ((link, frame), device) in frames.iter().zip(&device_ids) {
        for (key, column) in &frame.values {
            for (time, value) in frame.times.iter().zip(column) {
                if link.anonymous && frame.replay {
                    anonymous_days.insert(*time / crate::rules::DAY_NS);
                }
                times.push(sample_time(*time));
                channels.push(key.as_str());
                values.push(value.number());
                texts.push(value.text());
                devices.push(device.as_str());
            }
        }
    }
    // Without a session, only an explicitly replayed sample identical to a stored sample is
    // evidence of a resend. Bound each lookup to one day even if two dates are decades apart.
    let mut identical = HashSet::new();
    for day in anonymous_days {
        let start = sample_time(day * crate::rules::DAY_NS);
        let matches: Vec<i64> = sqlx::query_scalar(
            "SELECT incoming.position
             FROM unnest($1::timestamptz[], $2::text[], $3::float8[], $4::text[], $5::text[])
                  WITH ORDINALITY AS incoming(time, channel, value, text, device, position)
             JOIN sample s USING (time, channel, device)
             WHERE s.time >= $6 AND s.time < $7 AND s.value IS NOT DISTINCT FROM incoming.value
                   AND s.text IS NOT DISTINCT FROM incoming.text",
        )
        .bind(&times)
        .bind(&channels)
        .bind(&values)
        .bind(&texts)
        .bind(&devices)
        .bind(start)
        .bind(start + chrono::Duration::days(1))
        .persistent(false)
        .fetch_all(&mut *connection)
        .await?;
        identical.extend(matches.into_iter().map(|position| (position - 1) as usize));
    }
    let written: Vec<(String, DateTime<Utc>)> = sqlx::query_as(
        "INSERT INTO sample (time, channel, value, text, device)
         SELECT * FROM unnest($1::timestamptz[], $2::text[], $3::float8[], $4::text[], $5::text[])
         ON CONFLICT DO NOTHING RETURNING channel, time",
    )
    .bind(&times)
    .bind(&channels)
    .bind(values)
    .bind(texts)
    .bind(devices)
    .fetch_all(connection)
    .await?;
    // Only the first occurrence of a key in this batch can claim the inserted row.
    let mut inserted: HashSet<_> = written.iter().map(|(key, time)| (key.as_str(), *time)).collect();
    let mut keys = channels.into_iter().zip(times).enumerate();
    Ok(frames
        .iter()
        .map(|(link, frame)| {
            keys.by_ref()
                .take(frame.samples())
                .filter(|(index, key)| !(inserted.remove(key) || link.anonymous && frame.replay && identical.contains(index)))
                .count()
        })
        .collect())
}

type ProgressBySession<'a> = HashMap<(DeviceId, &'a str), Progress>;

async fn load_progress<'a>(connection: &mut PgConnection, frames: &[(&'a DeviceLink, &Frame)]) -> sqlx::Result<ProgressBySession<'a>> {
    let runs: HashSet<(DeviceId, &str)> = frames.iter().map(|(link, _)| (link.device, link.session.as_str())).collect();
    if runs.is_empty() {
        return Ok(HashMap::new());
    }
    let runs: Vec<_> = runs.into_iter().collect();
    let (devices, sessions): (Vec<String>, Vec<&str>) = runs.iter().map(|(device, session)| (device.to_string(), *session)).unzip();
    let replay = frames.iter().any(|(_, frame)| frame.replay);
    let known: Vec<(i64, Option<DateTime<Utc>>, i64)> = sqlx::query_as(
        "SELECT coalesce(s.seq, -1), s.time,
             CASE WHEN $3 THEN coalesce((SELECT first_seq - 1 FROM telemetry_gap g
                 WHERE g.device = s.device AND g.session = s.session AND conflicting_samples IS NULL
                 ORDER BY first_seq LIMIT 1), s.seq, -1) ELSE -1 END
         FROM unnest($1::text[], $2::text[]) WITH ORDINALITY AS run(device, session, position)
         LEFT JOIN device_session s USING (device, session) ORDER BY run.position",
    )
    .bind(devices)
    .bind(sessions)
    .bind(replay)
    .fetch_all(connection)
    .await?;
    Ok(runs.into_iter().zip(known.into_iter().map(|(seq, time, complete)| Progress { seq, time, complete, is_new: false })).collect())
}

async fn find_gaps(
    connection: &mut PgConnection,
    frames: &[(&DeviceLink, &Frame)],
    conflicts: &[usize],
    mut last: ProgressBySession<'_>,
) -> sqlx::Result<Vec<Gap>> {
    let mut gaps = Vec::new();
    for (index, (link, frame)) in frames.iter().enumerate() {
        let Some(progress) = last.get_mut(&(link.device, link.session.as_str())).filter(|progress| frame.seq > progress.seq) else {
            continue;
        };
        // The first sequence of an anonymous connection may continue an earlier one.
        let missing = if link.anonymous && progress.time.is_none() { 0 } else { (frame.seq - 1) - progress.seq };
        if missing > 0 {
            gaps.push(Gap {
                device: link.device,
                session: link.session.clone(),
                first_seq: progress.seq + 1,
                frames: missing,
                conflicting_samples: None,
                refused: 0,
                after: progress.time,
                before: sample_time(frame.start()),
            });
        }
        let count = conflicts.get(index).copied().unwrap_or_default() + frame.refused;
        if count > 0 {
            gaps.push(Gap {
                device: link.device,
                session: link.session.clone(),
                first_seq: frame.seq,
                frames: i64::from(count == frame.samples() + frame.refused),
                refused: frame.refused,
                conflicting_samples: Some(i64::try_from(count).unwrap_or(i64::MAX)),
                after: Some(sample_time(frame.start())),
                before: sample_time(frame.end()),
            });
        }
        progress.seq = frame.seq;
        progress.time = Some(sample_time(frame.end()));
        progress.is_new = true;
    }

    let (mut devices, mut sessions, mut seqs, mut times) = (vec![], vec![], vec![], vec![]);
    for ((device, session), progress) in last.iter().filter(|(_, progress)| progress.is_new) {
        devices.push(device.to_string());
        sessions.push(*session);
        seqs.push(progress.seq);
        times.push(progress.time);
    }
    if !devices.is_empty() {
        sqlx::query(
            "INSERT INTO device_session (device, session, seq, time) SELECT * FROM unnest($1::text[], $2::text[], $3::int8[], $4::timestamptz[])
             ON CONFLICT (device, session) DO UPDATE SET seq = excluded.seq, time = excluded.time",
        )
        .bind(devices)
        .bind(sessions)
        .bind(seqs)
        .bind(times)
        .execute(&mut *connection)
        .await?;
    }
    if !gaps.is_empty() {
        sqlx::query(
            "INSERT INTO telemetry_gap (device, session, first_seq, frames, conflicting_samples, after, before, found_at)
             SELECT *, now() FROM unnest($1::text[], $2::text[], $3::int8[], $4::int8[], $5::int8[], $6::timestamptz[], $7::timestamptz[])
             ON CONFLICT DO NOTHING",
        )
        .bind(db::column(&gaps, |gap| gap.device.to_string()))
        .bind(db::column(&gaps, |gap| gap.session.as_str()))
        .bind(db::column(&gaps, |gap| gap.first_seq))
        .bind(db::column(&gaps, |gap| gap.frames))
        .bind(db::column(&gaps, |gap| gap.conflicting_samples))
        .bind(db::column(&gaps, |gap| gap.after))
        .bind(db::column(&gaps, |gap| gap.before))
        .execute(&mut *connection)
        .await?;
    }
    Ok(gaps)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn discards_share_one_warning_until_a_quiet_minute_passes() {
        let device = DeviceId::parse("2000000001").unwrap();
        let mut episodes = Episodes::new();
        let start = Instant::now();
        let mut discard = |samples, after| warn_of_discards(&mut episodes, vec![(device, "Tank".into(), samples)], start + after).remove(0);
        let first = discard(1, Duration::ZERO);
        discard(2, EPISODE_GAP / 2);
        let third = discard(1, EPISODE_GAP);
        assert!(first.text.starts_with("Praxis discarded 1 sample from Tank"));
        assert!(third.text.starts_with("Praxis discarded 4 samples from Tank"));
        assert_eq!((first.id, first.started_at), (third.id, third.started_at));
        let later = discard(1, 2 * EPISODE_GAP);
        assert!(later.text.starts_with("Praxis discarded 1 sample from Tank"));
        assert_ne!(first.id, later.id);
    }
}
