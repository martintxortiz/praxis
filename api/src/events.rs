use std::{
    collections::{BTreeSet, HashMap, VecDeque},
    sync::Arc,
};

use chrono::{DateTime, Utc};
use serde::Serialize;
use serde_json::value::{RawValue, to_raw_value};
use sqlx::PgPool;
use tokio::sync::watch;
use uuid::Uuid;

use crate::{
    catalog::Catalog,
    hub::DeviceLink,
    journal::{Journal, Record},
    protocol::{ChannelKey, DeviceId, EventDefinition, Frame, Value, sample_time},
    rules::Level,
    storage::Deletion,
};

pub const PRAXIS: &str = "Praxis";
const MAX_RECENT: usize = 100;

#[derive(Clone, sqlx::FromRow)]
pub struct Event {
    pub id: Uuid,
    pub system: String,
    #[sqlx(try_from = "String")]
    pub level: Level,
    pub key: String,
    pub device: Option<String>,
    pub text: String,
    pub started_at: DateTime<Utc>,
    pub ended_at: Option<DateTime<Utc>>,
}

pub struct Snapshot {
    pub events: Box<RawValue>,
    pub systems: Box<RawValue>,
}

pub struct EventLog {
    journal: Journal,
    pub changed: watch::Sender<()>,
    recent: VecDeque<Event>,
    active: HashMap<String, Uuid>,
    systems: BTreeSet<String>,
    definitions: HashMap<ChannelKey, EventDefinition>,
    handled: HashMap<DeviceId, (String, i64)>,
    snapshot: Option<Arc<Snapshot>>,
}

impl EventLog {
    pub fn new(journal: Journal) -> Self {
        Self {
            journal,
            changed: watch::Sender::new(()),
            recent: VecDeque::new(),
            active: HashMap::new(),
            systems: BTreeSet::new(),
            definitions: HashMap::new(),
            handled: HashMap::new(),
            snapshot: None,
        }
    }

    pub async fn load(journal: Journal, pool: &PgPool, catalog: &Catalog) -> sqlx::Result<Self> {
        let mut recent: Vec<Event> = sqlx::query_as(
            "SELECT id, system, level, key, device, text, started_at, ended_at FROM event
             WHERE ended_at IS NULL OR id IN (SELECT id FROM event ORDER BY started_at DESC LIMIT $1) ORDER BY started_at",
        )
        .bind(i64::try_from(MAX_RECENT).unwrap_or(i64::MAX))
        .fetch_all(pool)
        .await?;
        let mut log = Self::new(journal);
        let mut newer: HashMap<String, DateTime<Utc>> = HashMap::new();
        for event in recent.iter_mut().rev().filter(|event| event.ended_at.is_none()) {
            if let Some(ended_at) = newer.insert(event.key.clone(), event.started_at) {
                event.ended_at = Some(ended_at);
                log.journal.write(Record::EventEnded { id: event.id, ended_at });
            } else {
                log.active.insert(event.key.clone(), event.id);
            }
        }
        log.recent = recent.into();
        log.definitions.clone_from(&catalog.events);
        log.update_systems(catalog);
        Ok(log)
    }

    fn mark_changed(&mut self) {
        self.snapshot = None;
        self.changed.send_replace(());
    }

    pub fn update_systems(&mut self, catalog: &Catalog) {
        let visible = self.definitions.iter().filter(|(key, _)| !catalog.archived_events.contains(*key));
        let systems: BTreeSet<String> = visible.map(|(_, definition)| definition.system.clone()).collect();
        if systems != self.systems {
            self.systems = systems;
            self.mark_changed();
        }
        let archived: Vec<String> = self.active.keys().filter(|key| catalog.archived_events.contains(key.as_str())).cloned().collect();
        for key in archived {
            self.end(&key, Utc::now());
        }
    }

    pub fn receive(&mut self, link: &DeviceLink, frame: &Frame, is_live: bool, catalog: &Catalog) {
        let received_at = Utc::now();
        for (key, definition) in &frame.channels {
            if let Some(event) = &definition.event {
                self.definitions.insert(key.clone(), event.clone());
            } else if self.definitions.remove(key).is_some() {
                self.end(key.as_str(), received_at);
            }
        }
        if !frame.channels.is_empty() {
            self.update_systems(catalog);
        }
        match self.handled.get_mut(&link.device) {
            Some((session, seq)) if *session == link.session => {
                if !is_live && frame.seq <= *seq {
                    return;
                }
                *seq = frame.seq;
            }
            _ => {
                self.handled.insert(link.device, (link.session.clone(), frame.seq));
            }
        }
        if self.definitions.is_empty() {
            return;
        }
        let end = sample_time(frame.end());
        for (key, values) in &frame.values {
            if !self.definitions.contains_key(key) || catalog.archived_events.contains(key) {
                continue;
            }
            for (time, value) in frame.times.iter().zip(values).filter(|(_, value)| **value != Value::Missing) {
                let measured_at = sample_time(*time);
                let at = if is_live { received_at - (end - measured_at) } else { measured_at };
                if *value != Value::Bool(true) {
                    self.end_if_newer(key.as_str(), at, !is_live);
                } else if !self.active.contains_key(key.as_str())
                    && let Some(EventDefinition { system, level, text }) = self.definitions.get(key).cloned()
                {
                    self.start(key.as_str(), Some(link.device), &system, level, text, at);
                }
            }
        }
    }

    pub fn add(&mut self, device: Option<DeviceId>, level: Level, text: String) {
        let now = Utc::now();
        self.push(Event {
            id: Uuid::new_v4(),
            system: PRAXIS.into(),
            level,
            key: String::new(),
            device: device.map(|device| device.to_string()),
            text,
            started_at: now,
            ended_at: Some(now),
        });
    }

    pub fn start(&mut self, key: &str, device: Option<DeviceId>, system: &str, level: Level, text: String, at: DateTime<Utc>) {
        if self.active.contains_key(key) {
            return;
        }
        let id = Uuid::new_v4();
        self.active.insert(key.into(), id);
        let device = device.map(|device| device.to_string());
        self.push(Event { id, system: system.into(), level, key: key.into(), device, text, started_at: at, ended_at: None });
    }

    pub fn end(&mut self, key: &str, at: DateTime<Utc>) {
        self.end_if_newer(key, at, false);
    }

    fn end_if_newer(&mut self, key: &str, at: DateTime<Utc>, require_newer: bool) {
        let Some(&id) = self.active.get(key) else { return };
        if require_newer && self.recent.iter().any(|event| event.id == id && at < event.started_at) {
            return;
        }
        self.active.remove(key);
        if let Some(event) = self.recent.iter_mut().find(|event| event.id == id) {
            let ended_at = at.max(event.started_at);
            event.ended_at = Some(ended_at);
            self.journal.write(Record::EventEnded { id, ended_at });
        }
        self.mark_changed();
    }

    pub fn forget(&mut self, deletion: &Deletion) -> Vec<Uuid> {
        self.recent.retain(|event| {
            event.ended_at.is_none() || event.started_at > deletion.api_time || !deletion.covers(event.device.as_deref(), &event.key)
        });
        self.mark_changed();
        self.active.values().copied().collect()
    }

    pub fn forget_definitions(&mut self, channels: &[String]) {
        for key in channels {
            self.definitions.remove(key.as_str());
            self.end(key, Utc::now());
        }
    }

    fn push(&mut self, event: Event) {
        self.journal.write(Record::EventStarted(event.clone()));
        self.recent.push_back(event);
        while self.recent.len() > MAX_RECENT {
            let Some(oldest) = self.recent.iter().position(|event| event.ended_at.is_some()) else { break };
            self.recent.remove(oldest);
        }
        self.mark_changed();
    }

    pub fn snapshot(&mut self) -> serde_json::Result<Arc<Snapshot>> {
        #[derive(Serialize)]
        struct EventMessage<'a> {
            id: Uuid,
            system: &'a str,
            level: Level,
            text: &'a str,
            device: Option<&'a str>,
            start: i64,
            end: Option<i64>,
        }
        if let Some(snapshot) = &self.snapshot {
            return Ok(Arc::clone(snapshot));
        }
        let events: Vec<EventMessage> = self
            .recent
            .iter()
            .map(|event| EventMessage {
                id: event.id,
                system: &event.system,
                level: event.level,
                text: &event.text,
                device: event.device.as_deref(),
                start: event.started_at.timestamp_millis(),
                end: event.ended_at.map(|time| time.timestamp_millis()),
            })
            .collect();
        let snapshot = Arc::new(Snapshot { events: to_raw_value(&events)?, systems: to_raw_value(&self.systems)? });
        self.snapshot = Some(Arc::clone(&snapshot));
        Ok(snapshot)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_active_alert_is_never_pushed_out() {
        let (journal, _records) = Journal::new();
        let mut log = EventLog::new(journal);
        for _ in 0..2 {
            log.start("a", None, PRAXIS, Level::Critical, "Old".into(), Utc::now());
        }
        for number in 0..MAX_RECENT * 2 {
            log.add(None, Level::Info, number.to_string());
        }
        assert_eq!((log.recent.len(), log.recent[0].text.as_str(), log.recent[1].text.as_str()), (MAX_RECENT, "Old", "101"));
        log.end("a", Utc::now());
        assert!(log.recent[0].ended_at.is_some());
        assert!(log.active.is_empty());
    }
}
