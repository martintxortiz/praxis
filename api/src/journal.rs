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
        while let Err(error) = db::limit(db::GIVE_UP, write(pool, record)).await {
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
    let (
        mut cmd_ids,
        mut cmd_devices,
        mut cmd_keys,
        mut cmd_values,
        mut cmd_priorities,
        mut cmd_senders,
        mut cmd_sent_at,
        mut cmd_outcomes,
        mut cmd_errors,
    ) = (vec![], vec![], vec![], vec![], vec![], vec![], vec![], vec![], vec![]);
    let (mut end_ids, mut end_devices, mut end_outcomes, mut end_errors, mut end_answered_at) = (vec![], vec![], vec![], vec![], vec![]);
    let (mut clk_devices, mut clk_measured_at, mut clk_offsets) = (vec![], vec![], vec![]);
    let (mut ev_ids, mut ev_systems, mut ev_levels, mut ev_keys, mut ev_devices, mut ev_texts, mut ev_started_at, mut ev_ended_at) =
        (vec![], vec![], vec![], vec![], vec![], vec![], vec![], vec![]);
    let (mut ev_end_ids, mut ev_end_at) = (vec![], vec![]);

    for record in batch {
        match record {
            Record::CommandSent { id, device, key, value, priority, sender, sent_at, outcome, error } => {
                cmd_ids.push(*id);
                cmd_devices.push(device.to_string());
                cmd_keys.push(key.as_str());
                cmd_values.push(value);
                cmd_priorities.push(priority.as_str());
                cmd_senders.push(sender.as_str());
                cmd_sent_at.push(*sent_at);
                cmd_outcomes.push(outcome.as_str());
                cmd_errors.push(error.as_deref());
            }
            Record::CommandEnded { id, device, outcome, error, answered_at } => {
                end_ids.push(*id);
                end_devices.push(device.to_string());
                end_outcomes.push(outcome.as_str());
                end_errors.push(error.as_deref());
                end_answered_at.push(*answered_at);
            }
            Record::ClockOffset { device, measured_at, offset_ms } => {
                clk_devices.push(device.to_string());
                clk_measured_at.push(*measured_at);
                clk_offsets.push(*offset_ms);
            }
            Record::EventStarted(event) => {
                ev_ids.push(event.id);
                ev_systems.push(event.system.as_str());
                ev_levels.push(event.level.as_str());
                ev_keys.push(event.key.as_str());
                ev_devices.push(event.device.as_deref());
                ev_texts.push(event.text.as_str());
                ev_started_at.push(event.started_at);
                ev_ended_at.push(event.ended_at);
            }
            Record::EventEnded { id, ended_at } => {
                ev_end_ids.push(*id);
                ev_end_at.push(*ended_at);
            }
            Record::Flush(_) => {}
        }
    }

    if !cmd_ids.is_empty() {
        sqlx::query(
            "INSERT INTO command_log (id, device, key, value, priority, sender, sent_at, outcome, error)
             SELECT * FROM unnest($1::uuid[], $2::text[], $3::text[], $4::jsonb[], $5::text[], $6::text[], $7::timestamptz[], $8::text[], $9::text[])
             ON CONFLICT DO NOTHING",
        )
        .bind(cmd_ids)
        .bind(cmd_devices)
        .bind(cmd_keys)
        .bind(cmd_values)
        .bind(cmd_priorities)
        .bind(cmd_senders)
        .bind(cmd_sent_at)
        .bind(cmd_outcomes)
        .bind(cmd_errors)
        .execute(&mut *transaction)
        .await?;
    }
    if !end_ids.is_empty() {
        sqlx::query(
            "UPDATE command_log SET outcome = ended.outcome, error = ended.error, answered_at = ended.answered_at
             FROM unnest($1::uuid[], $2::text[], $3::text[], $4::text[], $5::timestamptz[])
                 AS ended (id, device, outcome, error, answered_at)
             WHERE command_log.id = ended.id AND command_log.device = ended.device AND command_log.outcome = 'unknown'",
        )
        .bind(end_ids)
        .bind(end_devices)
        .bind(end_outcomes)
        .bind(end_errors)
        .bind(end_answered_at)
        .execute(&mut *transaction)
        .await?;
    }
    if !clk_devices.is_empty() {
        sqlx::query(
            "INSERT INTO clock_offset (device, measured_at, offset_ms)
             SELECT * FROM unnest($1::text[], $2::timestamptz[], $3::float8[]) ON CONFLICT DO NOTHING",
        )
        .bind(clk_devices)
        .bind(clk_measured_at)
        .bind(clk_offsets)
        .execute(&mut *transaction)
        .await?;
    }
    if !ev_ids.is_empty() {
        sqlx::query(
            "INSERT INTO event (id, system, level, key, device, text, started_at, ended_at)
             SELECT * FROM unnest($1::uuid[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::timestamptz[], $8::timestamptz[])
             ON CONFLICT DO NOTHING",
        )
        .bind(ev_ids)
        .bind(ev_systems)
        .bind(ev_levels)
        .bind(ev_keys)
        .bind(ev_devices)
        .bind(ev_texts)
        .bind(ev_started_at)
        .bind(ev_ended_at)
        .execute(&mut *transaction)
        .await?;
    }
    if !ev_end_ids.is_empty() {
        sqlx::query(
            "UPDATE event SET ended_at = ended.ended_at
             FROM unnest($1::uuid[], $2::timestamptz[]) AS ended (id, ended_at)
             WHERE event.id = ended.id",
        )
        .bind(ev_end_ids)
        .bind(ev_end_at)
        .execute(&mut *transaction)
        .await?;
    }
    transaction.commit().await
}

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
