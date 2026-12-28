//! Writes records in the background and in order, so that a slow or broken database never delays a command.
//!
//! Separate from the recorder, so that neither can hold up the other.

use std::time::Duration;

use chrono::{DateTime, Utc};
use serde_json::Value as Json;
use sqlx::PgPool;
use tokio::{
    sync::{mpsc, oneshot},
    time,
};
use uuid::Uuid;

use crate::{
    commands::Outcome,
    db,
    events::Event,
    protocol::{ChannelKey, DeviceId},
    rules::Priority,
};

/// The pause after the database refused a record.
const RETRY: Duration = Duration::from_secs(1);
/// Up to about 100 MB. Only reached when an event starts and ends all the time while the database is down for long.
const MAX_WAITING: usize = 100_000;

/// One change to write to the database.
pub enum Record {
    /// What one device was told to do. It stays `unknown` if the API stops before the answer.
    CommandSent {
        id: Uuid,
        device: DeviceId,
        key: ChannelKey,
        value: Json,
        priority: Priority,
        /// The name of the user.
        sender: String,
        sent_at: DateTime<Utc>,
        outcome: Outcome,
        error: Option<String>,
    },
    CommandEnded {
        id: Uuid,
        device: DeviceId,
        outcome: Outcome,
        error: Option<String>,
        answered_at: Option<DateTime<Utc>>,
    },
    ClockOffset {
        device: DeviceId,
        measured_at: DateTime<Utc>,
        offset_ms: f64,
    },
    EventStarted(Event),
    EventEnded {
        id: Uuid,
        ended_at: DateTime<Utc>,
    },
    /// Answers once everything before it is written.
    Flush(oneshot::Sender<()>),
}

/// ponytail: kept in memory, so stopping the API while the database is down loses what is waiting. The log of the API still has it.
#[derive(Clone)]
pub struct Journal(mpsc::Sender<Record>);

impl Journal {
    pub fn new() -> (Self, mpsc::Receiver<Record>) {
        let (sender, receiver) = mpsc::channel(MAX_WAITING);
        (Self(sender), receiver)
    }

    /// Queues a record. Never waits, so a slow database does not delay a command.
    pub fn write(&self, record: Record) {
        if let Err(error) = self.0.try_send(record) {
            tracing::error!("Lost a record: {error}");
        }
    }

    /// Waits until everything that is in the queue now is written. Returns false when that takes too long.
    pub async fn flush(&self, limit: Duration) -> bool {
        let (sender, written) = oneshot::channel();
        let flush = async { self.0.send(Record::Flush(sender)).await.is_ok() && written.await.is_ok() };
        time::timeout(limit, flush).await.unwrap_or(false)
    }

    /// Call this before the API stops.
    pub async fn finish(&self, limit: Duration) {
        if !self.flush(limit).await {
            tracing::error!("Lost the records that could not be written");
        }
    }
}

/// Writes the records one by one, in the order they were queued.
pub async fn run(pool: PgPool, mut records: mpsc::Receiver<Record>) {
    while let Some(record) = records.recv().await {
        if let Record::Flush(written) = record {
            let _ = written.send(()); // whoever asked may have given up
            continue;
        }
        while let Err(error) = db::limit(db::GIVE_UP, write(&pool, &record)).await {
            if db::is_bad_data(&error) {
                tracing::error!("Lost a record that the database does not accept: {error}");
                break; // trying again would hold up everything after it
            }
            tracing::error!("Could not write to the journal, trying again: {error}");
            time::sleep(RETRY).await;
        }
    }
}

/// A connection can break after a record was stored, and then it is written again. ON CONFLICT makes that harmless.
async fn write(pool: &PgPool, record: &Record) -> sqlx::Result<()> {
    let query = match record {
        Record::CommandSent { id, device, key, value, priority, sender, sent_at, outcome, error } => sqlx::query(
            "INSERT INTO command_log (id, device, key, value, priority, sender, sent_at, outcome, error)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT DO NOTHING",
        )
        .bind(id)
        .bind(device.to_string())
        .bind(key.as_str())
        .bind(value)
        .bind(priority.as_str())
        .bind(sender)
        .bind(sent_at)
        .bind(outcome.as_str())
        .bind(error),
        // An answer that comes late still replaces `unknown`, but nothing replaces an answer.
        Record::CommandEnded { id, device, outcome, error, answered_at } => sqlx::query(
            "UPDATE command_log SET outcome = $3, error = $4, answered_at = $5 WHERE id = $1 AND device = $2 AND outcome = 'unknown'",
        )
        .bind(id)
        .bind(device.to_string())
        .bind(outcome.as_str())
        .bind(error)
        .bind(answered_at),
        Record::ClockOffset { device, measured_at, offset_ms } => {
            sqlx::query("INSERT INTO clock_offset (device, measured_at, offset_ms) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING")
                .bind(device.to_string())
                .bind(measured_at)
                .bind(offset_ms)
        }
        Record::EventStarted(event) => sqlx::query(
            "INSERT INTO event (id, system, level, key, device, text, started_at, ended_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT DO NOTHING",
        )
        .bind(event.id)
        .bind(&event.system)
        .bind(event.level.as_str())
        .bind(&event.key)
        .bind(&event.device)
        .bind(&event.text)
        .bind(event.started_at)
        .bind(event.ended_at),
        Record::EventEnded { id, ended_at } => sqlx::query("UPDATE event SET ended_at = $2 WHERE id = $1").bind(id).bind(ended_at),
        Record::Flush(_) => return Ok(()),
    };
    query.execute(pool).await?;
    Ok(())
}
