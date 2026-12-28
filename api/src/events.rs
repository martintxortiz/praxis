//! What happened, and what is wrong right now. An alert is an event of a higher level than `info`.
//!
//! The events of devices are channels, see `EventDefinition`. Praxis itself adds the ones about devices and the database.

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

/// The system of everything that Praxis itself noticed.
pub const PRAXIS: &str = "Praxis";
/// How many events viewers get. Active alerts are always among them.
const MAX_RECENT: usize = 100;

/// Something that happened at one moment, or that lasts until its cause is gone.
#[derive(Clone, sqlx::FromRow)]
pub struct Event {
    pub id: Uuid,
    pub system: String,
    #[sqlx(try_from = "String")]
    pub level: Level,
    /// Its channel, or what Praxis noticed. Only one event with the same key is active. Empty for a single moment.
    pub key: String,
    /// The ID of the device that it is about. None when it is about Praxis itself.
    pub device: Option<String>,
    pub text: String,
    /// By the clock of the API, like `ended_at`. Only what happened while a device was offline has the time of the device.
    pub started_at: DateTime<Utc>,
    /// None while it is active.
    pub ended_at: Option<DateTime<Utc>>,
}

/// What every viewer gets after a change, as JSON.
pub struct Snapshot {
    pub events: Box<RawValue>,
    pub systems: Box<RawValue>,
}

/// The newest events and every active one. Kept in memory, so that alerts about the database still reach the viewers.
pub struct EventLog {
    journal: Journal,
    pub changed: watch::Sender<()>,
    /// From old to new.
    recent: VecDeque<Event>,
    /// The IDs of active events, by key.
    active: HashMap<String, Uuid>,
    /// Those that have events defined, also when nothing happened.
    systems: BTreeSet<String>,
    /// Also of archived channels.
    definitions: HashMap<ChannelKey, EventDefinition>,
    /// The session and `seq` of the last frame of each device.
    handled: HashMap<DeviceId, (String, i64)>,
    /// Made once for all viewers. None after a change.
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

    /// Continues where the API stopped. Events that are over end when their cause is checked again.
    pub async fn load(journal: Journal, pool: &PgPool, catalog: &Catalog) -> sqlx::Result<Self> {
        let mut recent: Vec<Event> = sqlx::query_as(
            "SELECT id, system, level, key, device, text, started_at, ended_at FROM event
             WHERE ended_at IS NULL OR id IN (SELECT id FROM event ORDER BY started_at DESC LIMIT $1) ORDER BY started_at",
        )
        .bind(i64::try_from(MAX_RECENT).unwrap_or(i64::MAX))
        .fetch_all(pool)
        .await?;
        let mut log = Self::new(journal);
        // From new to old. When the end of an event was lost, a newer one with the same key shows that it is over.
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
        log.definitions.clone_from(&catalog.events); // devices only send them when they connect
        log.update_systems(catalog);
        Ok(log)
    }

    /// Drops the snapshot and wakes every viewer.
    fn mark_changed(&mut self) {
        self.snapshot = None;
        self.changed.send_replace(());
    }

    /// Call this after a definition changed, or when a channel may have been archived.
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

    /// Starts and ends the events of a device. Frames from while it was offline count too, because something may have happened.
    pub fn receive(&mut self, link: &DeviceLink, frame: &Frame, is_live: bool, catalog: &Catalog) {
        let received_at = Utc::now();
        for (key, definition) in &frame.channels {
            if let Some(event) = &definition.event {
                self.definitions.insert(key.clone(), event.clone());
            } else if self.definitions.remove(key).is_some() {
                self.end(key.as_str(), received_at); // the code of the device changed
            }
        }
        if !frame.channels.is_empty() {
            self.update_systems(catalog);
        }
        // A device sends frames again that were not confirmed, and those must not start an event twice.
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
        let at = if is_live { received_at } else { sample_time(frame.time) };
        for (key, value) in &frame.values {
            // Without a valid reading nobody knows, so the event stays as it is.
            if *value == Value::Missing || catalog.archived_events.contains(key) {
                continue;
            }
            let Some(definition) = self.definitions.get(key) else { continue };
            if *value != Value::Bool(true) {
                self.end(key.as_str(), at);
            } else if !self.active.contains_key(key.as_str()) {
                let EventDefinition { system, level, text } = definition.clone();
                self.start(key.as_str(), Some(link.device), &system, level, text, at);
            }
        }
    }

    /// Records something that happened just now, to a device or to Praxis itself.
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

    /// Starts the event with this key, unless it is active already.
    pub fn start(&mut self, key: &str, device: Option<DeviceId>, system: &str, level: Level, text: String, at: DateTime<Utc>) {
        if self.active.contains_key(key) {
            return;
        }
        let id = Uuid::new_v4();
        self.active.insert(key.into(), id);
        let device = device.map(|device| device.to_string());
        self.push(Event { id, system: system.into(), level, key: key.into(), device, text, started_at: at, ended_at: None });
    }

    /// Ends the event with this key, if it is active.
    pub fn end(&mut self, key: &str, at: DateTime<Utc>) {
        let Some(id) = self.active.remove(key) else { return };
        // Active events are always among the recent ones.
        if let Some(event) = self.recent.iter_mut().find(|event| event.id == id) {
            let ended_at = at.max(event.started_at); // the clock of the device can be behind
            event.ended_at = Some(ended_at);
            self.journal.write(Record::EventEnded { id, ended_at });
        }
        self.mark_changed();
    }

    /// Forgets the events that are deleted. Returns the IDs of the active ones, which stay until their cause is gone.
    ///
    /// ponytail: older events of other devices only take their place after a restart of the API.
    pub fn forget(&mut self, deletion: &Deletion) -> Vec<Uuid> {
        self.recent.retain(|event| {
            event.ended_at.is_none() || event.started_at > deletion.api_time || !deletion.covers(event.device.as_deref(), &event.key)
        });
        self.mark_changed();
        self.active.values().copied().collect()
    }

    /// Call this after these channels were removed from the tree, and before the catalog is read again. A device that still has one
    /// defines it again when it connects.
    pub fn forget_definitions(&mut self, channels: &[String]) {
        for key in channels {
            self.definitions.remove(key.as_str());
            self.end(key, Utc::now());
        }
    }

    /// Adds an event. When there are too many, the oldest one that has ended is removed from memory.
    fn push(&mut self, event: Event) {
        self.journal.write(Record::EventStarted(event.clone()));
        self.recent.push_back(event);
        if self.recent.len() > MAX_RECENT
            && let Some(oldest) = self.recent.iter().position(|event| event.ended_at.is_some())
        {
            self.recent.remove(oldest);
        }
        self.mark_changed();
    }

    /// Returns the events and systems as JSON, and builds it only after a change.
    pub fn snapshot(&mut self) -> serde_json::Result<Arc<Snapshot>> {
        /// Times are in Unix milliseconds.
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
            log.start("a", None, PRAXIS, Level::Critical, "Old".into(), Utc::now()); // the second time changes nothing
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
