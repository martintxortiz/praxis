use std::{
    env,
    fs::{self, File},
    io::{self, BufRead, BufReader, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    time::Duration,
};

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value as Json;
use sqlx::PgPool;
use tokio::{
    sync::{Notify, watch},
    task, time,
};
use uuid::Uuid;

use crate::{
    db::{self, column},
    events::Event,
    lock,
    protocol::ChannelKey,
    rules::{Level, Outcome, Priority},
};

const RETRY: Duration = Duration::from_secs(1);
const MAX_BATCH: usize = 500;
const SEGMENT_BYTES: u64 = 8 * 1024 * 1024;
const SYNC_WITHIN: Duration = Duration::from_secs(5);
const REJECTED: &str = "rejected.log";

#[derive(Serialize, Deserialize)]
pub enum Record {
    CommandSent {
        id: Uuid,
        device: String,
        key: ChannelKey,
        value: Json,
        priority: Priority,
        sender: String,
        sent_at: DateTime<Utc>,
        outcome: Outcome,
        error: Option<String>,
    },
    CommandEnded {
        id: Uuid,
        device: String,
        outcome: Outcome,
        error: Option<String>,
        answered_at: Option<DateTime<Utc>>,
    },
    ClockOffset {
        device: String,
        measured_at: DateTime<Utc>,
        offset_ms: f64,
    },
    EventStarted(Event),
    EventProgress {
        device: String,
        session: String,
        seq: i64,
    },
    EventEnded {
        id: Uuid,
        ended_at: DateTime<Utc>,
    },
}

// One writer owns the directory. Only the database worker advances the read position.
// A restart repeats at most the committed part of the oldest segment. Record IDs never change.
struct Files {
    directory: PathBuf,
    _owner: File,
    first: u64,
    offset: u64,
    last: u64,
    file: Arc<File>,
    length: u64,
    unsaved: Vec<u8>,
}

fn path(directory: &Path, number: u64) -> PathBuf {
    directory.join(format!("{number}.jsonl"))
}

fn open_segment(directory: &Path, number: u64) -> io::Result<File> {
    let file = File::options().create(true).append(true).read(true).open(path(directory, number))?;
    #[cfg(unix)]
    File::open(directory)?.sync_all()?;
    Ok(file)
}

// Each line contains a whole dispatch or all event changes and the progress of one frame.
// A kill during append can leave one incomplete line at the end.
// Never skip a malformed complete record. An operator must inspect that file.
fn recover_tail(file: &mut File) -> io::Result<u64> {
    let length = file.metadata()?.len();
    let mut end = length;
    let mut block = [0; 4096];
    while end != 0 {
        let start = end.saturating_sub(block.len() as u64);
        let bytes = block.get_mut(..(end - start) as usize).ok_or_else(|| io::Error::other("invalid journal offset"))?;
        file.seek(SeekFrom::Start(start))?;
        file.read_exact(bytes)?;
        if let Some(position) = bytes.iter().rposition(|byte| *byte == b'\n') {
            end = start + position as u64 + 1;
            break;
        }
        end = start;
    }
    if end != length {
        tracing::error!("The last journal record was incomplete. Removed {} bytes", length - end);
        file.set_len(end)?;
        file.sync_all()?;
    }
    Ok(end)
}

impl Files {
    fn open(directory: PathBuf) -> io::Result<Self> {
        fs::create_dir_all(&directory)?;
        let owner = File::options().create(true).append(true).open(directory.join("lock"))?;
        owner.try_lock().map_err(io::Error::from)?;
        let mut segments = Vec::new();
        for entry in fs::read_dir(&directory)? {
            let entry = entry?.path();
            if entry.extension().is_some_and(|ext| ext == "jsonl") {
                let number = entry.file_stem().and_then(|name| name.to_str()).and_then(|name| name.parse::<u64>().ok());
                segments.push(number.ok_or_else(|| io::Error::other("invalid journal file name"))?);
            }
        }
        segments.sort_unstable();
        let first = segments.first().copied().unwrap_or(0);
        let last = segments.last().copied().unwrap_or(0);
        if last - first > segments.len().saturating_sub(1) as u64 {
            return Err(io::Error::other("missing journal segment"));
        }
        let mut file = open_segment(&directory, last)?;
        let length = recover_tail(&mut file)?;
        Ok(Self { directory, _owner: owner, first, offset: 0, last, file: Arc::new(file), length, unsaved: Vec::new() })
    }

    fn append(&mut self, bytes: &[u8]) -> io::Result<()> {
        // Remove a partial write before retrying, even if the earlier truncate failed.
        let actual = self.file.metadata()?.len();
        if actual < self.length {
            return Err(io::Error::other("the journal shrank before delivery"));
        }
        if actual > self.length {
            self.file.set_len(self.length)?;
        }
        if self.length >= SEGMENT_BYTES {
            let next = self.last.checked_add(1).ok_or_else(|| io::Error::other("journal segment number overflow"))?;
            // The sync task sees only the newest file.
            self.file.sync_data()?;
            self.file = Arc::new(open_segment(&self.directory, next)?);
            self.last = next;
            self.length = 0;
        }
        if let Err(error) = (&*self.file).write_all(bytes) {
            self.file.set_len(self.length)?;
            return Err(error);
        }
        self.length += bytes.len() as u64;
        Ok(())
    }

    fn retry_unsaved(&mut self) -> io::Result<()> {
        if self.unsaved.is_empty() {
            return Ok(());
        }
        let bytes = std::mem::take(&mut self.unsaved);
        if let Err(error) = self.append(&bytes) {
            self.unsaved = bytes;
            return Err(error);
        }
        Ok(())
    }

    fn read(&mut self) -> io::Result<(Vec<Record>, u64)> {
        if self.first == self.last && self.offset == self.length {
            return Ok((Vec::new(), 0));
        }
        let mut file = File::open(path(&self.directory, self.first))?;
        file.seek(SeekFrom::Start(self.offset))?;
        let end = if self.first == self.last { self.length } else { file.metadata()?.len() };
        if end <= self.offset || file.metadata()?.len() < end {
            return Err(io::Error::other("the journal shrank before delivery"));
        }
        let mut input = BufReader::new(file.take(end - self.offset));
        let mut batch = Vec::new();
        let mut length = 0;
        let mut line = Vec::new();
        while batch.len() < MAX_BATCH && length < SEGMENT_BYTES {
            line.clear();
            let bytes = input.read_until(b'\n', &mut line)?;
            if bytes == 0 {
                break;
            }
            if line.last() != Some(&b'\n') {
                return Err(io::Error::other("incomplete journal segment"));
            }
            let records: Vec<Record> = serde_json::from_slice(&line)?;
            if records.is_empty() {
                return Err(io::Error::other("empty journal record"));
            }
            batch.extend(records);
            length += bytes as u64;
        }
        Ok((batch, length))
    }

    fn reject(&self, record: &Record) -> io::Result<()> {
        let mut line = serde_json::to_vec(record)?;
        line.push(b'\n');
        let mut file = File::options().create(true).append(true).open(self.directory.join(REJECTED))?;
        file.write_all(&line)?;
        file.sync_all()
    }

    fn commit(&mut self, length: u64) -> io::Result<()> {
        let next = self.offset + length;
        if self.first != self.last {
            let old = path(&self.directory, self.first);
            if next == fs::metadata(&old)?.len() {
                fs::remove_file(old)?;
                self.first += 1;
                self.offset = 0;
                #[cfg(unix)]
                File::open(&self.directory)?.sync_all()?;
                return Ok(());
            }
        } else if next == self.length {
            self.file.set_len(0)?;
            self.length = 0;
            self.offset = 0;
            return Ok(());
        }
        self.offset = next;
        Ok(())
    }
}

// A write reaches the file before it returns, so it survives a kill of the API. A separate task syncs the file,
// so a slow disk never holds a lock that telemetry needs. Positions count the bytes of all records of this process.
pub struct Journal {
    files: Mutex<Files>,
    position: AtomicU64,
    synced: watch::Sender<u64>,
    written: Notify,
    wake: Notify,
    failed: AtomicBool,
    delayed: AtomicBool,
    lost: AtomicBool,
}

impl Journal {
    pub fn open() -> io::Result<Arc<Self>> {
        let directory = env::var_os("PRAXIS_JOURNAL_DIR").map_or_else(|| PathBuf::from(".praxis-journal"), PathBuf::from);
        Self::at(directory)
    }

    pub fn at(directory: PathBuf) -> io::Result<Arc<Self>> {
        Ok(Arc::new(Self {
            files: Mutex::new(Files::open(directory)?),
            position: AtomicU64::new(0),
            synced: watch::Sender::new(0),
            written: Notify::new(),
            wake: Notify::new(),
            failed: AtomicBool::new(false),
            delayed: AtomicBool::new(false),
            lost: AtomicBool::new(false),
        }))
    }

    pub fn is_healthy(&self) -> bool {
        self.is_durable() && !self.is_delayed()
    }

    pub fn is_delayed(&self) -> bool {
        self.delayed.load(Ordering::Relaxed)
    }

    pub fn position(&self) -> u64 {
        self.position.load(Ordering::Relaxed)
    }

    pub fn synced(&self) -> watch::Receiver<u64> {
        self.synced.subscribe()
    }

    pub fn is_durable(&self) -> bool {
        self.is_writable() && !self.has_loss()
    }

    pub fn has_loss(&self) -> bool {
        self.lost.load(Ordering::Relaxed)
    }

    pub fn is_writable(&self) -> bool {
        !self.failed.load(Ordering::Relaxed)
    }

    pub fn retry(&self) {
        if self.is_writable() {
            return;
        }
        let mut files = lock(&self.files);
        if !files.unsaved.is_empty() && files.retry_unsaved().is_ok() {
            self.failed.store(false, Ordering::Relaxed);
            self.written.notify_one();
            self.wake.notify_one();
        }
    }

    pub fn write(&self, record: Record) -> bool {
        self.write_batch(&[record])
    }

    pub fn write_batch(&self, records: &[Record]) -> bool {
        if records.is_empty() {
            return true;
        }
        let mut bytes = Vec::new();
        if let Err(error) = serde_json::to_writer(&mut bytes, records) {
            tracing::error!("Could not encode a journal record: {error}");
            self.failed.store(true, Ordering::Relaxed);
            return false;
        }
        bytes.push(b'\n');
        let mut files = lock(&self.files);
        let result = files.retry_unsaved().and_then(|()| files.append(&bytes));
        self.failed.store(result.is_err(), Ordering::Relaxed);
        self.written.notify_one();
        self.wake.notify_one();
        let is_refused = result.is_err() && matches!(records.first(), Some(Record::CommandSent { .. }));
        if !is_refused {
            self.position.fetch_add(bytes.len() as u64, Ordering::Relaxed);
        }
        if let Err(error) = result {
            tracing::error!("Could not save {} journal records on disk: {error}", records.len());
            // Never queue a dispatch that we refused. Keep up to one segment of events and
            // answers in memory. Report an actual loss until the next process starts.
            if !is_refused {
                if files.unsaved.len() + bytes.len() <= SEGMENT_BYTES as usize {
                    files.unsaved.extend(bytes);
                } else {
                    self.lost.store(true, Ordering::Relaxed);
                    tracing::error!("The emergency journal buffer is full. Lost {} records", records.len());
                }
            }
            return false;
        }
        true
    }

    // Waits until the disk has all earlier records. Returns false when it does not confirm them in time.
    pub async fn wait_synced(&self) -> bool {
        let position = self.position();
        let mut synced = self.synced();
        time::timeout(SYNC_WITHIN, synced.wait_for(|synced| *synced >= position)).await.is_ok_and(|waited| waited.is_ok())
    }

    pub async fn sync(self: Arc<Self>) {
        loop {
            self.written.notified().await;
            let (file, position) = {
                let files = lock(&self.files);
                (Arc::clone(&files.file), self.position() - files.unsaved.len() as u64)
            };
            // After a loss no later position may count as saved. The devices then keep their copies until a restart.
            if self.has_loss() {
                continue;
            }
            match task::spawn_blocking(move || file.sync_data()).await.map_err(io::Error::other).flatten() {
                Ok(()) => {
                    self.synced.send_replace(position);
                }
                // The system may drop the unsaved pages after an error, so a second sync proves nothing.
                Err(error) => {
                    self.lost.store(true, Ordering::Relaxed);
                    tracing::error!("Could not sync the journal. Restart the API after you repair the disk: {error}");
                }
            }
        }
    }

    // Replay before loading active events. The database transaction commits before the file shrinks.
    pub async fn drain(&self, pool: &PgPool) -> sqlx::Result<()> {
        loop {
            let (batch, bytes) = lock(&self.files).read()?;
            if batch.is_empty() {
                return Ok(());
            }
            match db::limit(db::GIVE_UP, write_batch(pool, &batch)).await {
                Err(error) if db::is_bad_data(&error) => self.write_each(pool, &batch).await?,
                written => written?,
            }
            lock(&self.files).commit(bytes)?;
        }
    }

    // One record that the database never accepts must not hold back all later records.
    async fn write_each(&self, pool: &PgPool, batch: &[Record]) -> sqlx::Result<()> {
        for record in batch {
            match db::limit(db::GIVE_UP, write_batch(pool, std::slice::from_ref(record))).await {
                Err(error) if db::is_bad_data(&error) => {
                    tracing::error!("The database refused a journal record. Moved it to {REJECTED}: {error}");
                    lock(&self.files).reject(record)?;
                    let text =
                        format!("The database refused a command or event record. Praxis keeps it in {REJECTED} of the journal folder");
                    write_batch(pool, &[Record::EventStarted(Event::notice(None, Level::Critical, text))]).await?;
                }
                written => written?,
            }
        }
        Ok(())
    }

    pub async fn run(self: Arc<Self>, pool: PgPool) {
        loop {
            self.wake.notified().await;
            while let Err(error) = self.drain(&pool).await {
                self.delayed.store(true, Ordering::Relaxed);
                tracing::error!("The journal still has records on disk. Retrying in one second: {error}");
                time::sleep(RETRY).await;
            }
            self.delayed.store(false, Ordering::Relaxed);
        }
    }

    pub async fn finish(&self, limit: Duration) {
        let drained = async {
            while lock(&self.files).length != 0 || !self.is_writable() {
                self.retry();
                time::sleep(Duration::from_millis(10)).await;
            }
        };
        if time::timeout(limit, drained).await.is_err() {
            if !self.is_writable() {
                tracing::error!("The journal disk is unavailable. The records still in memory will be lost");
            }
            tracing::warn!("The next API process will deliver the remaining journal records on disk");
        }
    }
}

async fn write_batch(pool: &PgPool, batch: &[Record]) -> sqlx::Result<()> {
    let mut transaction = pool.begin().await?;
    let mut started = Vec::new();
    let mut ended = Vec::new();
    for record in batch {
        // Only events come in floods. The rest is written in order, because a late answer has to replace a timeout.
        let query = match record {
            Record::CommandSent { id, device, key, value, priority, sender, sent_at, outcome, error } => sqlx::query(
                "INSERT INTO command_log (id, device, key, value, priority, sender, sent_at, outcome, error)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT DO NOTHING",
            )
            .bind(id)
            .bind(device)
            .bind(key.as_str())
            .bind(value)
            .bind(priority.as_str())
            .bind(sender)
            .bind(sent_at)
            .bind(outcome.as_str())
            .bind(error),
            Record::CommandEnded { id, device, outcome, error, answered_at } => sqlx::query(
                "UPDATE command_log SET outcome = $3, error = $4, answered_at = $5 WHERE id = $1 AND device = $2 AND outcome = 'unknown'",
            )
            .bind(id)
            .bind(device)
            .bind(outcome.as_str())
            .bind(error)
            .bind(answered_at),
            Record::ClockOffset { device, measured_at, offset_ms } => {
                sqlx::query("INSERT INTO clock_offset (device, measured_at, offset_ms) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING")
                    .bind(device)
                    .bind(measured_at)
                    .bind(offset_ms)
            }
            Record::EventProgress { device, session, seq } => sqlx::query(
                "INSERT INTO event_progress (device, session, seq) VALUES ($1, $2, $3)
                 ON CONFLICT (device) DO UPDATE SET session = excluded.session, seq = excluded.seq",
            )
            .bind(device)
            .bind(session)
            .bind(seq),
            Record::EventStarted(event) => {
                started.push(event);
                continue;
            }
            Record::EventEnded { id, ended_at } => {
                ended.push((*id, *ended_at));
                continue;
            }
        };
        query.execute(&mut *transaction).await?;
    }
    if !started.is_empty() {
        insert_events(&mut transaction, &started).await?;
    }
    if !ended.is_empty() {
        sqlx::query(
            "UPDATE event SET ended_at = ended.ended_at
             FROM unnest($1::uuid[], $2::timestamptz[]) AS ended (id, ended_at)
             WHERE event.id = ended.id AND event.ended_at IS NULL",
        )
        .bind(column(&ended, |(id, _)| *id))
        .bind(column(&ended, |(_, ended_at)| *ended_at))
        .execute(&mut *transaction)
        .await?;
    }
    transaction.commit().await
}

// A finished event can arrive again with a new total. A repeated start of an alert must not open it again.
pub async fn insert_events(connection: &mut sqlx::PgConnection, started: &[&Event]) -> sqlx::Result<()> {
    sqlx::query(
            "INSERT INTO event (id, system, level, key, device, text, started_at, ended_at)
             SELECT * FROM unnest($1::uuid[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::timestamptz[], $8::timestamptz[])
             ON CONFLICT (id) DO UPDATE SET text = excluded.text, ended_at = excluded.ended_at WHERE excluded.ended_at IS NOT NULL",
        )
        .bind(column(started, |event| event.id))
        .bind(column(started, |event| event.system.as_str()))
        .bind(column(started, |event| event.level.as_str()))
        .bind(column(started, |event| event.key.as_str()))
        .bind(column(started, |event| event.device.as_deref()))
        .bind(column(started, |event| event.text.as_str()))
        .bind(column(started, |event| event.started_at))
        .bind(column(started, |event| event.ended_at))
        .execute(connection)
        .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_torn_tail_can_be_skipped() {
        let directory = env::temp_dir().join(Uuid::new_v4().to_string());
        let mut files = Files::open(directory.clone()).unwrap();
        assert!(Files::open(directory.clone()).is_err());
        files.append(b"invalid\npartial").unwrap();
        drop(files);
        let mut recovered = Files::open(directory.clone()).unwrap();
        assert_eq!(recovered.length, 8);
        assert!(recovered.read().is_err());
        drop(recovered);
        fs::remove_dir_all(directory).unwrap();
    }

    #[tokio::test]
    async fn a_record_counts_as_saved_only_after_a_sync() {
        let directory = env::temp_dir().join(Uuid::new_v4().to_string());
        let journal = Journal::at(directory.clone()).unwrap();
        let ended = || Record::EventEnded { id: Uuid::nil(), ended_at: Utc::now() };
        assert!(journal.write(ended()));
        assert!(*journal.synced().borrow() < journal.position());
        let sync = tokio::spawn(Arc::clone(&journal).sync());
        assert!(journal.wait_synced().await);
        // After a loss, later records still reach the file but no longer count as saved.
        journal.lost.store(true, Ordering::Relaxed);
        let saved = journal.position();
        assert!(journal.write(ended()));
        time::sleep(Duration::from_millis(50)).await;
        assert_eq!(*journal.synced().borrow(), saved);
        sync.abort();
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn a_segment_remains_until_its_last_transaction_commits() {
        let directory = env::temp_dir().join(Uuid::new_v4().to_string());
        let mut files = Files::open(directory.clone()).unwrap();
        let mut line = serde_json::to_vec(&[Record::EventEnded { id: Uuid::nil(), ended_at: Utc::now() }]).unwrap();
        line.push(b'\n');
        let mut first = line.clone();
        first.resize(SEGMENT_BYTES as usize, b' ');
        first.extend(&line);
        files.append(&first).unwrap();
        files.append(&line).unwrap();
        drop(files);
        let mut files = Files::open(directory.clone()).unwrap();
        assert_eq!((files.first, files.last), (0, 1));
        files.commit(line.len() as u64).unwrap();
        assert!(path(&directory, 0).exists());
        files.commit(SEGMENT_BYTES).unwrap();
        assert!(!path(&directory, 0).exists());
        let (records, length) = files.read().unwrap();
        assert_eq!(records.len(), 1);
        files.commit(length).unwrap();
        assert_eq!(files.length, 0);
        drop(files);
        fs::remove_dir_all(directory).unwrap();
    }
}
