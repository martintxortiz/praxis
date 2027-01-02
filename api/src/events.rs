use std::{
    collections::{BTreeSet, HashMap, VecDeque},
    sync::Arc,
};

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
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
};

pub const PRAXIS: &str = "Praxis";
const MAX_RECENT: usize = 100;

#[derive(Clone, Serialize, Deserialize, sqlx::FromRow)]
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

impl Event {
    pub fn notice(device: Option<DeviceId>, level: Level, text: String) -> Self {
        let now = Utc::now();
        Self {
            id: Uuid::new_v4(),
            system: PRAXIS.into(),
            level,
            key: String::new(),
            device: device.map(|device| device.to_string()),
            text,
            started_at: now,
            ended_at: Some(now),
        }
    }
}

pub struct Snapshot {
    pub events: Box<RawValue>,
    pub systems: Box<RawValue>,
}

pub struct EventLog {
    journal: Arc<Journal>,
    batch: Option<Vec<Record>>,
    pub changed: watch::Sender<()>,
    recent: VecDeque<Event>,
    active: HashMap<String, Uuid>,
    systems: BTreeSet<String>,
    definitions: HashMap<ChannelKey, EventDefinition>,
    handled: HashMap<DeviceId, (String, i64)>,
    snapshot: Option<Arc<Snapshot>>,
}

impl EventLog {
    pub fn new(journal: Arc<Journal>) -> Self {
        Self {
            journal,
            batch: None,
            changed: watch::Sender::new(()),
            recent: VecDeque::new(),
            active: HashMap::new(),
            systems: BTreeSet::new(),
            definitions: HashMap::new(),
            handled: HashMap::new(),
            snapshot: None,
        }
    }

    pub async fn load(journal: Arc<Journal>, pool: &PgPool, catalog: &Catalog) -> sqlx::Result<Self> {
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
        log.trim();
        let handled: Vec<(String, String, i64)> = sqlx::query_as("SELECT device, session, seq FROM event_progress").fetch_all(pool).await?;
        for (device, session, seq) in handled {
            if let Some(device) = DeviceId::parse(&device) {
                log.handled.insert(device, (session, seq));
            }
        }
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

    fn record(&mut self, record: Record) {
        if let Some(batch) = &mut self.batch {
            batch.push(record);
        } else {
            self.journal.write(record);
        }
    }

    // Returns the journal position that must be on disk before the device may forget this frame.
    pub fn receive(&mut self, link: &DeviceLink, frame: &Frame, is_live: bool, catalog: &Catalog) -> u64 {
        // One record covers every event transition in the frame.
        self.batch = Some(Vec::new());
        self.apply(link, frame, is_live, catalog);
        if let Some(mut batch) = self.batch.take()
            && !batch.is_empty()
        {
            if !link.anonymous {
                batch.push(Record::EventProgress { device: link.device.to_string(), session: link.session.clone(), seq: frame.seq });
            }
            self.journal.write_batch(&batch);
        }
        // A resend can carry an event that an earlier connection wrote, so each frame of such a device waits.
        if self.handled.contains_key(&link.device) { self.journal.position() } else { 0 }
    }

    fn apply(&mut self, link: &DeviceLink, frame: &Frame, is_live: bool, catalog: &Catalog) {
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
        if self.definitions.is_empty() || !frame.values.keys().any(|key| self.definitions.contains_key(key)) {
            return;
        }
        match self.handled.get_mut(&link.device) {
            Some((session, seq)) if *session == link.session => {
                if frame.seq <= *seq {
                    return;
                }
                *seq = frame.seq;
            }
            _ => {
                self.handled.insert(link.device, (link.session.clone(), frame.seq));
            }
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
        self.push(Event::notice(device, level, text));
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
            self.record(Record::EventEnded { id, ended_at });
            self.trim();
        }
        self.mark_changed();
    }

    pub fn forget_device(&mut self, device: DeviceId) {
        self.handled.remove(&device);
    }

    pub fn forget_definitions(&mut self, channels: &[String]) {
        for key in channels {
            self.definitions.remove(key.as_str());
            self.end(key, Utc::now());
        }
    }

    fn push(&mut self, event: Event) {
        self.record(Record::EventStarted(event.clone()));
        self.publish(event);
    }

    // A warning with a running total arrives again with the same ID.
    pub fn publish(&mut self, event: Event) {
        if let Some(earlier) = self.recent.iter_mut().find(|earlier| earlier.id == event.id) {
            *earlier = event;
        } else {
            self.recent.push_back(event);
            self.trim();
        }
        self.mark_changed();
    }

    fn trim(&mut self) {
        while self.recent.len() > MAX_RECENT {
            let Some(oldest) = self.recent.iter().position(|event| event.ended_at.is_some()) else { break };
            self.recent.remove(oldest);
        }
        if self.recent.capacity() > 4 * MAX_RECENT && self.recent.len() < self.recent.capacity() / 4 {
            self.recent.shrink_to_fit();
        }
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
    fn a_burst_of_alerts_releases_its_history_when_the_alerts_end() {
        let directory = std::env::temp_dir().join(Uuid::new_v4().to_string());
        let mut log = EventLog::new(Journal::at(directory.clone()).unwrap());
        for i in 0..MAX_RECENT + 10 {
            log.start(&i.to_string(), None, PRAXIS, Level::Critical, "Active".into(), Utc::now());
        }
        assert_eq!(log.recent.len(), MAX_RECENT + 10);
        for i in 0..MAX_RECENT + 10 {
            log.end(&i.to_string(), Utc::now());
        }
        assert_eq!(log.recent.len(), MAX_RECENT);
        assert!(log.recent.iter().all(|event| event.ended_at.is_some()));
        drop(log);
        std::fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn an_active_alert_is_never_pushed_out() {
        let directory = std::env::temp_dir().join(Uuid::new_v4().to_string());
        let journal = Journal::at(directory.clone()).unwrap();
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
        drop(log);
        std::fs::remove_dir_all(directory).unwrap();
    }
}
