//! Stores frames in the order they arrive. A frame is confirmed to its device only once it is committed.

use std::{
    collections::{HashMap, HashSet},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicUsize, Ordering},
    },
    time::{Duration, Instant},
};

use chrono::{DateTime, Utc};
use sqlx::{Connection, PgConnection, Postgres, Transaction};
use tokio::{
    sync::{OwnedSemaphorePermit, Semaphore, mpsc},
    time,
};

use crate::{
    Shared, db,
    hub::DeviceLink,
    lock,
    protocol::{ChannelDefinition, ChannelKey, Commands, DeviceId, Frame, Value, sample_time},
    rules::{DataType, Level},
    tree,
};

/// How much memory the queue can use. Without space, frames are left out and their devices send them again.
const MAX_QUEUED_BYTES: usize = 250_000_000;
/// A batch takes no more messages once it has this many samples.
const BATCH_SAMPLES: usize = 20_000;
/// The pause after the database refused a batch.
const RETRY: Duration = Duration::from_secs(1);
/// A batch that takes longer means that the database does not answer.
const STUCK: Duration = Duration::from_secs(5);

/// What a device sent that belongs in the database.
enum Message {
    Frame(Frame),
    Commands(Commands),
}

/// A message with the connection that it came from.
struct Queued {
    link: Arc<DeviceLink>,
    message: Message,
    /// Its part of `MAX_QUEUED_BYTES`, which is free again when this is dropped.
    _space: Option<OwnedSemaphorePermit>,
}

impl Queued {
    fn samples(&self) -> usize {
        match &self.message {
            Message::Frame(frame) => frame.values.len(),
            Message::Commands(_) => 0,
        }
    }
}

#[derive(Default)]
struct Status {
    has_failed: bool,
    storing_since: Option<Instant>,
}

/// What the rest of the API sees of the recorder.
pub struct Recorder {
    queue: mpsc::UnboundedSender<Queued>,
    space: Arc<Semaphore>,
    /// Including the batch that is being stored.
    queued_samples: AtomicUsize,
    status: Mutex<Status>,
    has_smaller_tree: AtomicBool,
}

impl Recorder {
    pub fn new() -> (Self, Queue) {
        let (queue, messages) = mpsc::unbounded_channel();
        let space = Arc::new(Semaphore::new(MAX_QUEUED_BYTES));
        let recorder =
            Self { queue, space, queued_samples: AtomicUsize::new(0), status: Mutex::default(), has_smaller_tree: AtomicBool::new(false) };
        (recorder, Queue(messages))
    }

    /// False while the database refuses a batch, or does not answer.
    pub fn is_storing(&self) -> bool {
        let status = lock(&self.status);
        !status.has_failed && status.storing_since.is_none_or(|since| since.elapsed() < STUCK)
    }

    pub fn queued_samples(&self) -> usize {
        self.queued_samples.load(Ordering::Relaxed)
    }

    /// Call this after devices or channels were removed from the trees. Those that are sent again are then added again.
    pub fn forget_tree(&self) {
        self.has_smaller_tree.store(true, Ordering::Relaxed);
    }

    /// Whether the queue has enough space for skipped frames to be sent again.
    pub fn has_caught_up(&self) -> bool {
        self.space.available_permits() > MAX_QUEUED_BYTES / 2
    }

    /// Queues a frame. Returns false when there is no space for it.
    pub fn try_add(&self, link: &Arc<DeviceLink>, frame: Frame) -> bool {
        self.try_push(link, Message::Frame(frame))
    }

    /// In the same queue as frames, so that both never create the same folder. Never waits, because commands work without the database.
    /// Returns false when there is no space.
    pub fn try_add_commands(&self, link: &Arc<DeviceLink>, commands: Commands) -> bool {
        self.try_push(link, Message::Commands(commands))
    }

    /// Queues a frame, and waits until there is space for it.
    pub async fn add(&self, link: &Arc<DeviceLink>, frame: Frame) {
        let message = Message::Frame(frame);
        let space = Arc::clone(&self.space).acquire_many_owned(size(&message)).await.ok();
        self.push(link, message, space);
    }

    fn try_push(&self, link: &Arc<DeviceLink>, message: Message) -> bool {
        let Ok(space) = Arc::clone(&self.space).try_acquire_many_owned(size(&message)) else { return false };
        self.push(link, message, Some(space));
        true
    }

    fn push(&self, link: &Arc<DeviceLink>, message: Message, space: Option<OwnedSemaphorePermit>) {
        let queued = Queued { link: Arc::clone(link), message, _space: space };
        self.queued_samples.fetch_add(queued.samples(), Ordering::Relaxed);
        if self.queue.send(queued).is_err() {
            tracing::error!("Lost a frame, because the API is stopping"); // not confirmed, so its device sends it again
        }
    }
}

/// Roughly what a message takes in memory.
fn size(message: &Message) -> u32 {
    let content: usize = match message {
        Message::Frame(frame) => {
            let values = frame.values.iter().map(|(key, value)| {
                let text = if let Value::Text(text) = value { text.len() } else { 0 };
                150 + key.as_str().len() + text
            });
            values.sum::<usize>() + frame.channels.len() * 800
        }
        Message::Commands(commands) => commands.keys().map(|key| 150 + key.as_str().len()).sum(),
    };
    let bytes = 500 + content;
    u32::try_from(bytes.min(MAX_QUEUED_BYTES)).unwrap_or(u32::MAX)
}

/// The end of the queue that `run` reads.
pub struct Queue(mpsc::UnboundedReceiver<Queued>);

/// What the last frame of a device was, and whether that changed.
struct Progress {
    seq: i64,
    time: Option<DateTime<Utc>>,
    is_new: bool,
}

/// Frames that never arrived, such as those a device had to forget because the API was gone for too long.
struct Gap {
    device: DeviceId,
    session: String,
    first_seq: i64,
    frames: i64,
    /// The last frame before the gap, by the clock of the device. None when the first frames of the run are missing.
    after: Option<DateTime<Utc>>,
    before: DateTime<Utc>,
}

/// The result of storing a batch.
struct Stored {
    has_changed_tree: bool,
    gaps: Vec<Gap>,
}

/// Stores the batches, and remembers what is in the tree already.
struct Worker {
    app: Shared,
    /// Channels that are in the tree with a type, so there is no need to look again.
    channels: HashSet<ChannelKey>,
    devices: HashSet<DeviceId>,
}

/// Collects queued messages into batches, stores them, and confirms them to their devices.
pub async fn run(app: Shared, mut queue: Queue) {
    let mut worker = Worker { app: Arc::clone(&app), channels: HashSet::new(), devices: HashSet::new() };
    while let Some(first) = queue.0.recv().await {
        let mut samples = first.samples();
        let mut batch = vec![first];
        while samples < BATCH_SAMPLES
            && batch.len() < BATCH_SAMPLES
            && let Ok(next) = queue.0.try_recv()
        {
            samples += next.samples();
            batch.push(next);
        }

        // Never gives up on a batch: frames are checked on arrival, so a failure is the database's and not theirs.
        let mut has_duplicates = false;
        let stored = loop {
            lock(&app.recorder.status).storing_since = Some(Instant::now());
            match db::limit(db::GIVE_UP, worker.store(&batch, has_duplicates)).await {
                Ok(stored) => break stored,
                // Some samples are stored already. That is rare: only after a lost connection.
                Err(sqlx::Error::Database(error)) if error.is_unique_violation() && !has_duplicates => has_duplicates = true,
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

        let mut missing: HashMap<DeviceId, i64> = HashMap::new();
        for gap in stored.gaps {
            let after = gap.after.map_or_else(|| "the start".into(), |time| time.to_string());
            tracing::warn!("Device {}: {} frames are missing between {after} and {}", gap.device, gap.frames, gap.before);
            let frames = missing.entry(gap.device).or_default();
            *frames = frames.saturating_add(gap.frames);
        }
        // One event for each device. A batch can have thousands of gaps, which would push everything else off the screen.
        for (device, frames) in missing {
            let name = app.catalog.get().device_name(device);
            let word = if frames == 1 { "frame" } else { "frames" };
            lock(&app.events).add(Some(device), Level::Warning, format!("{frames} {word} of {name} did not arrive"));
        }
        for queued in batch {
            if let Message::Frame(frame) = queued.message {
                queued.link.stored.send_replace(Some(frame.seq));
            }
        }
    }
}

impl Worker {
    /// Stores one batch in one transaction. `has_duplicates` is true when some of its samples may be stored already.
    async fn store(&mut self, batch: &[Queued], has_duplicates: bool) -> sqlx::Result<Stored> {
        if self.app.recorder.has_smaller_tree.swap(false, Ordering::Relaxed) {
            self.channels.clear();
            self.devices.clear();
        }
        let frames: Vec<(&DeviceLink, &Frame)> = batch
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
            for (key, value) in &frame.values {
                if self.channels.contains(key) && !channels.contains_key(key) {
                    continue;
                }
                channels.entry(key).or_insert(link.device);
                if let Some(guess) = value.guess_type() {
                    types.entry(key).or_insert(guess);
                }
            }
        }
        types.extend(definitions.iter().filter_map(|(key, definition)| Some((*key, definition.data_type?))));
        let devices: HashSet<DeviceId> = batch.iter().map(|queued| queued.link.device).filter(|id| !self.devices.contains(id)).collect();

        let mut transaction = self.app.pools.background.begin().await?;
        let mut has_changed_tree = false;
        if !devices.is_empty() {
            let mut savepoint = transaction.begin().await?;
            let change = tree::add_devices(&mut savepoint, &devices).await;
            has_changed_tree |= settle(savepoint, change).await?;
        }
        if !channels.is_empty() {
            let mut savepoint = transaction.begin().await?;
            let change = tree::update_channels(&mut savepoint, &channels, &definitions, &types).await;
            has_changed_tree |= settle(savepoint, change).await?;
        }
        for queued in batch {
            if let Message::Commands(commands) = &queued.message {
                let mut savepoint = transaction.begin().await?;
                let change = tree::update_commands(&mut savepoint, queued.link.device, commands).await;
                has_changed_tree |= settle(savepoint, change).await?;
            }
        }
        if has_duplicates {
            insert_new_samples(&mut transaction, &frames).await?;
        } else {
            copy_samples(&mut transaction, &frames).await?;
        }
        let gaps = find_gaps(&mut transaction, &frames).await?;
        transaction.commit().await?;

        // Devices that do not send types leave them open until there is a value, so those channels are looked at again.
        self.channels.extend(channels.into_keys().filter(|key| types.contains_key(key)).cloned());
        self.devices.extend(devices);
        Ok(Stored { has_changed_tree, gaps })
    }
}

/// Keeps a change to the tree. One that is not possible is undone, because a problem with one node must never stop the samples of
/// every device. Trouble with the database itself is returned, to try the batch again.
async fn settle(savepoint: Transaction<'_, Postgres>, change: sqlx::Result<bool>) -> sqlx::Result<bool> {
    match change {
        Err(error) if db::is_bad_data(&error) => {
            tracing::error!("Could not update the tree. The samples are stored without it: {error}");
            savepoint.rollback().await?;
            Ok(false)
        }
        change => {
            let has_changed = change?;
            savepoint.commit().await?;
            Ok(has_changed)
        }
    }
}

/// COPY is several times faster than INSERT, but fails when any sample is already there.
async fn copy_samples(connection: &mut PgConnection, frames: &[(&DeviceLink, &Frame)]) -> sqlx::Result<()> {
    if frames.iter().all(|(_, frame)| frame.values.is_empty()) {
        return Ok(());
    }
    let mut copy = connection.copy_in_raw("COPY sample (time, channel, value, text, device) FROM STDIN (FORMAT BINARY)").await?;
    copy.send(encode_samples(frames)).await?;
    copy.finish().await?;
    Ok(())
}

/// The binary format of COPY: a header, then for each row the number of columns, and for each column its length and its bytes.
fn encode_samples(frames: &[(&DeviceLink, &Frame)]) -> Vec<u8> {
    /// PostgreSQL counts from the year 2000, in microseconds.
    const EPOCH: i64 = 946_684_800_000_000;
    const COLUMNS: i16 = 5;
    const NULL: i32 = -1;

    fn put(buffer: &mut Vec<u8>, column: Option<&[u8]>) {
        // A column here has at most a few thousand bytes.
        let length = column.map_or(NULL, |bytes| i32::try_from(bytes.len()).unwrap_or(i32::MAX));
        buffer.extend_from_slice(&length.to_be_bytes());
        buffer.extend_from_slice(column.unwrap_or_default());
    }

    let samples: usize = frames.iter().map(|(_, frame)| frame.values.len()).sum();
    let mut buffer = Vec::with_capacity(32 + samples * 80);
    buffer.extend_from_slice(b"PGCOPY\n\xff\r\n\0");
    buffer.extend_from_slice(&[0; 8]); // no flags, and no extension of the header
    for (link, frame) in frames {
        let time = (frame.time / 1000 - EPOCH).to_be_bytes();
        let device = link.device.to_string();
        for (key, value) in &frame.values {
            buffer.extend_from_slice(&COLUMNS.to_be_bytes());
            put(&mut buffer, Some(&time));
            put(&mut buffer, Some(key.as_str().as_bytes()));
            put(&mut buffer, value.number().map(f64::to_be_bytes).as_ref().map(<[u8; 8]>::as_slice));
            put(&mut buffer, if let Value::Text(text) = value { Some(text.as_bytes()) } else { None });
            put(&mut buffer, Some(device.as_bytes()));
        }
    }
    buffer.extend_from_slice(&(-1_i16).to_be_bytes()); // the end
    buffer
}

/// Stores samples, except those that are already stored.
async fn insert_new_samples(connection: &mut PgConnection, frames: &[(&DeviceLink, &Frame)]) -> sqlx::Result<()> {
    let (mut times, mut channels, mut values, mut texts, mut devices) = (vec![], vec![], vec![], vec![], vec![]);
    for (link, frame) in frames {
        for (key, value) in &frame.values {
            times.push(sample_time(frame.time));
            channels.push(key.as_str());
            values.push(value.number());
            texts.push(if let Value::Text(text) = value { Some(&**text) } else { None });
            devices.push(link.device.to_string());
        }
    }
    sqlx::query(
        "INSERT INTO sample (time, channel, value, text, device)
         SELECT * FROM unnest($1::timestamptz[], $2::text[], $3::float8[], $4::text[], $5::text[]) ON CONFLICT DO NOTHING",
    )
    .bind(times)
    .bind(channels)
    .bind(values)
    .bind(texts)
    .bind(devices)
    .execute(connection)
    .await?;
    Ok(())
}

/// Compares the frames with the last ones that were stored, and records what is missing.
///
/// Frames that are sent again have a lower `seq`, which is not a gap.
async fn find_gaps(connection: &mut PgConnection, frames: &[(&DeviceLink, &Frame)]) -> sqlx::Result<Vec<Gap>> {
    let runs: HashSet<(DeviceId, &str)> =
        frames.iter().filter(|(link, _)| !link.session.is_empty()).map(|(link, _)| (link.device, link.session.as_str())).collect();
    if runs.is_empty() {
        return Ok(Vec::new());
    }
    let (devices, sessions): (Vec<String>, Vec<&str>) = runs.iter().map(|(device, session)| (device.to_string(), *session)).unzip();
    let known: Vec<(String, String, i64, DateTime<Utc>)> = sqlx::query_as(
        "SELECT device, session, seq, time FROM device_session WHERE (device, session) IN (SELECT * FROM unnest($1::text[], $2::text[]))",
    )
    .bind(devices)
    .bind(sessions)
    .fetch_all(&mut *connection)
    .await?;
    let mut last: HashMap<(DeviceId, &str), Progress> =
        runs.into_iter().map(|run| (run, Progress { seq: -1, time: None, is_new: false })).collect();
    for (device, session, seq, time) in &known {
        if let Some(progress) = DeviceId::parse(device).and_then(|device| last.get_mut(&(device, session.as_str()))) {
            (progress.seq, progress.time) = (*seq, Some(*time));
        }
    }

    let mut gaps = Vec::new();
    for (link, frame) in frames {
        let Some(progress) = last.get_mut(&(link.device, link.session.as_str())).filter(|progress| frame.seq > progress.seq) else {
            continue;
        };
        let measured_at = sample_time(frame.time);
        let missing = frame.seq.saturating_sub(progress.seq).saturating_sub(1);
        if missing > 0 {
            gaps.push(Gap {
                device: link.device,
                session: link.session.clone(),
                first_seq: progress.seq + 1,
                frames: missing,
                after: progress.time,
                before: measured_at,
            });
        }
        *progress = Progress { seq: frame.seq, time: Some(measured_at), is_new: true };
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
    for gap in &gaps {
        sqlx::query(
            "INSERT INTO telemetry_gap (device, session, first_seq, frames, after, before, found_at)
             VALUES ($1, $2, $3, $4, $5, $6, now()) ON CONFLICT DO NOTHING",
        )
        .bind(gap.device.to_string())
        .bind(&gap.session)
        .bind(gap.first_seq)
        .bind(gap.frames)
        .bind(gap.after)
        .bind(gap.before)
        .execute(&mut *connection)
        .await?;
    }
    Ok(gaps)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn commands_need_space_in_the_queue_too() {
        let (outbox, _outgoing) = mpsc::channel(1);
        let link = Arc::new(DeviceLink::new(DeviceId::parse("1000000001").unwrap(), String::new(), outbox));
        let commands = HashMap::from([(ChannelKey::parse("a").unwrap(), DataType::Bool)]);
        let (recorder, mut queue) = Recorder::new();
        assert!(recorder.try_add_commands(&link, commands.clone()));
        let rest = u32::try_from(recorder.space.available_permits()).unwrap();
        let _full = recorder.space.try_acquire_many(rest).unwrap();
        assert!(!recorder.try_add_commands(&link, commands.clone()));
        drop(queue.0.try_recv().unwrap()); // stored
        assert!(recorder.try_add_commands(&link, commands));
    }
}
