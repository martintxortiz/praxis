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
    db::{self, column},
    events::Event,
    protocol::{ChannelKey, DeviceId},
    rules::Priority,
};

const RETRY: Duration = Duration::from_secs(1);
const MAX_WAITING: usize = 100_000;
const MAX_BATCH: usize = 500;

pub enum Record {
    CommandSent {
        id: Uuid,
        device: DeviceId,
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
    Flush(oneshot::Sender<()>),
}

#[derive(Clone)]
pub struct Journal(mpsc::Sender<Record>);

impl Journal {
    pub fn new() -> (Self, mpsc::Receiver<Record>) {
        let (sender, receiver) = mpsc::channel(MAX_WAITING);
        (Self(sender), receiver)
    }

    pub fn write(&self, record: Record) -> bool {
        if let Err(error) = self.0.try_send(record) {
            tracing::error!("Lost a record: {error}");
            return false;
        }
        true
    }

    pub async fn flush(&self, limit: Duration) -> bool {
        let (sender, written) = oneshot::channel();
        let flush = async { self.0.send(Record::Flush(sender)).await.is_ok() && written.await.is_ok() };
        time::timeout(limit, flush).await.unwrap_or(false)
    }

    pub async fn finish(&self, limit: Duration) {
        if !self.flush(limit).await {
            tracing::error!("Lost the records that could not be written");
        }
    }
}

pub async fn run(pool: PgPool, mut records: mpsc::Receiver<Record>) {
    while let Some(first) = records.recv().await {
        let mut batch = Vec::new();
        let mut flushes = Vec::new();
        match first {
            Record::Flush(written) => flushes.push(written),
            record => batch.push(record),
        }
        while batch.len() < MAX_BATCH
            && let Ok(next) = records.try_recv()
        {
            match next {
                Record::Flush(written) => flushes.push(written),
                record => batch.push(record),
            }
        }
        if !batch.is_empty() {
            while let Err(error) = db::limit(db::GIVE_UP, write_batch(&pool, &batch)).await {
                if db::is_bad_data(&error) {
                    write_each(&pool, &batch).await;
                    break;
                }
                tracing::error!("Could not write {} records to the journal, trying again: {error}", batch.len());
                time::sleep(RETRY).await;
            }
        }
        for written in flushes {
            let _ = written.send(());
        }
    }
}

async fn write_each(pool: &PgPool, batch: &[Record]) {
    for record in batch {
        while let Err(error) = db::limit(db::GIVE_UP, write_batch(pool, std::slice::from_ref(record))).await {
            if db::is_bad_data(&error) {
                tracing::error!("Lost a record that the database does not accept: {error}");
                break;
            }
            tracing::error!("Could not write to the journal, trying again: {error}");
            time::sleep(RETRY).await;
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
            .bind(device.to_string())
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
            Record::EventStarted(event) => {
                started.push(event);
                continue;
            }
            Record::EventEnded { id, ended_at } => {
                ended.push((*id, *ended_at));
                continue;
            }
            Record::Flush(_) => continue,
        };
        query.execute(&mut *transaction).await?;
    }
    if !started.is_empty() {
        sqlx::query(
            "INSERT INTO event (id, system, level, key, device, text, started_at, ended_at)
             SELECT * FROM unnest($1::uuid[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::timestamptz[], $8::timestamptz[])
             ON CONFLICT DO NOTHING",
        )
        .bind(column(&started, |event| event.id))
        .bind(column(&started, |event| event.system.as_str()))
        .bind(column(&started, |event| event.level.as_str()))
        .bind(column(&started, |event| event.key.as_str()))
        .bind(column(&started, |event| event.device.as_deref()))
        .bind(column(&started, |event| event.text.as_str()))
        .bind(column(&started, |event| event.started_at))
        .bind(column(&started, |event| event.ended_at))
        .execute(&mut *transaction)
        .await?;
    }
    if !ended.is_empty() {
        sqlx::query(
            "UPDATE event SET ended_at = ended.ended_at
             FROM unnest($1::uuid[], $2::timestamptz[]) AS ended (id, ended_at)
             WHERE event.id = ended.id",
        )
        .bind(column(&ended, |(id, _)| *id))
        .bind(column(&ended, |(_, ended_at)| *ended_at))
        .execute(&mut *transaction)
        .await?;
    }
    transaction.commit().await
}
