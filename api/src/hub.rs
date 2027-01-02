use std::{
    collections::{HashMap, HashSet, hash_map::Entry},
    mem,
    sync::{Arc, Mutex},
    time::Instant,
};

use chrono::Utc;
use serde::Serialize;
use tokio::sync::{Notify, mpsc, oneshot, watch};
use uuid::Uuid;

use crate::{
    journey::{Journey, RoundTrip},
    lock,
    protocol::{ChannelKey, CommandResult, Commands, DeviceId, Frame, Value, sample_time},
    rules::{DataType, NodeType},
};

pub enum Outgoing {
    Error(String),
    Command { json: String, start_by: Instant },
}

type Pending = HashMap<Uuid, oneshot::Sender<CommandResult>>;

#[derive(Serialize)]
pub struct LastMessage {
    messages: u64,
    ms: u64,
}

// A frame that is in the database. Its events are safe once the journal is on disk up to the position.
#[derive(Clone, Copy)]
pub struct Stored {
    pub seq: i64,
    pub journal_position: u64,
}

pub struct DeviceLink {
    pub device: DeviceId,
    pub session: String,
    pub anonymous: bool,
    pub outbox: mpsc::Sender<Outgoing>,
    pub stored: watch::Sender<Option<Stored>>,
    pub storage_error: watch::Sender<bool>,
    pub round_trip: RoundTrip,
    received: Mutex<(u64, Instant)>,
    pending: Mutex<Option<Pending>>,
}

impl DeviceLink {
    pub fn new(device: DeviceId, session: String, outbox: mpsc::Sender<Outgoing>) -> Self {
        let anonymous = session.is_empty();
        // Clients can supply at most 64 characters. A local identity can never match one of theirs.
        let session = if anonymous { format!("connection without a session identifier: {}", Uuid::new_v4()) } else { session };
        Self {
            device,
            session,
            anonymous,
            outbox,
            stored: watch::Sender::new(None),
            storage_error: watch::Sender::new(false),
            round_trip: RoundTrip::default(),
            received: Mutex::new((0, Instant::now())),
            pending: Mutex::new(Some(HashMap::new())),
        }
    }

    pub fn count_message(&self) {
        let mut received = lock(&self.received);
        *received = (received.0.saturating_add(1), Instant::now());
    }

    pub fn last_message(&self) -> LastMessage {
        let (messages, at) = *lock(&self.received);
        LastMessage { messages, ms: u64::try_from(at.elapsed().as_millis()).unwrap_or(u64::MAX) }
    }

    fn is_open(&self) -> bool {
        lock(&self.pending).is_some()
    }

    fn close(&self) {
        lock(&self.pending).take();
    }

    pub fn expect_result(&self, command: Uuid) -> Option<oneshot::Receiver<CommandResult>> {
        let (sender, receiver) = oneshot::channel();
        lock(&self.pending).as_mut()?.insert(command, sender);
        Some(receiver)
    }

    pub fn forget_result(&self, command: Uuid) {
        if let Some(pending) = lock(&self.pending).as_mut() {
            pending.remove(&command);
        }
    }

    #[cfg(test)]
    pub fn pending_count(&self) -> usize {
        lock(&self.pending).as_ref().map_or(0, HashMap::len)
    }

    pub fn finish(&self, command: Uuid, result: CommandResult) -> Result<(), CommandResult> {
        let waiting = lock(&self.pending).as_mut().and_then(|pending| pending.remove(&command));
        match waiting {
            Some(sender) => sender.send(result),
            None => Err(result),
        }
    }
}

#[derive(Clone)]
pub struct Reading {
    pub value: Value,
    pub time: i64,
    /// Present for live readings received during this run. Seeded and backfilled readings use `time` for age.
    pub received_at: Option<Instant>,
    pub device: DeviceId,
    /// How many samples the channel had, up to this one.
    pub samples: u64,
    /// A reading from before a viewer chose its channel has none, because it waited for that viewer.
    pub journey: Option<Journey>,
}

impl Reading {
    pub fn age_ms(&self) -> u128 {
        match self.received_at {
            Some(received_at) => received_at.elapsed().as_millis(),
            None => {
                let elapsed = Utc::now().signed_duration_since(sample_time(self.time)).num_milliseconds();
                u128::try_from(elapsed.max(0)).unwrap_or(0)
            }
        }
    }
}

pub struct Change {
    pub newest: Reading,
    pub peaks: Vec<Reading>,
}

impl Change {
    fn new(newest: Reading) -> Self {
        Self { newest, peaks: Vec::new() }
    }

    fn add(&mut self, reading: Reading) {
        let previous = mem::replace(&mut self.newest, reading);
        if previous.value.number().is_none() {
            return;
        }
        self.peaks.push(previous);
        if self.peaks.len() < 3 {
            return;
        }
        let numbers = || self.peaks.iter().filter_map(|peak| peak.value.number()).enumerate();
        let lowest = numbers().min_by(|(_, a), (_, b)| a.total_cmp(b)).map(|(index, _)| index);
        let highest = numbers().max_by(|(_, a), (_, b)| a.total_cmp(b)).map(|(index, _)| index);
        let mut index = 0;
        self.peaks.retain(|_| {
            let is_peak = Some(index) == lowest || Some(index) == highest;
            index += 1;
            is_peak
        });
    }
}

#[derive(Default)]
pub struct Viewer {
    changes: Mutex<HashMap<ChannelKey, Change>>,
    pub has_changes: Notify,
    pub traced: Mutex<HashSet<ChannelKey>>,
    pub round_trip: RoundTrip,
}

impl Viewer {
    fn add_readings(&self, key: &ChannelKey, readings: &[Reading]) {
        let Some((first, rest)) = readings.split_first() else { return };
        let mut changes = lock(&self.changes);
        let change = if let Some(change) = changes.get_mut(key) {
            change.add(first.clone());
            change
        } else {
            changes.entry(key.clone()).or_insert_with(|| Change::new(first.clone()))
        };
        for reading in rest {
            change.add(reading.clone());
        }
        drop(changes);
        self.has_changes.notify_one();
    }

    pub fn take_changes(&self) -> HashMap<ChannelKey, Change> {
        mem::take(&mut lock(&self.changes))
    }
}

#[derive(Default)]
struct Channel {
    latest: Option<Reading>,
    owner: Option<Arc<DeviceLink>>,
    data_type: Option<DataType>,
    samples: u64,
    viewers: Vec<Arc<Viewer>>,
}

impl Channel {
    fn other_owner(&self, link: &DeviceLink) -> Option<DeviceId> {
        let owner = self.owner.as_ref()?;
        (owner.device != link.device && owner.is_open()).then_some(owner.device)
    }

    fn is_unused(&self) -> bool {
        self.viewers.is_empty() && self.latest.is_none() && self.owner.is_none() && self.data_type.is_none()
    }
}

struct Commandable {
    link: Arc<DeviceLink>,
    commands: Commands,
}

#[derive(Default)]
pub struct Hub {
    channels: HashMap<ChannelKey, Channel>,
    commandable: HashMap<DeviceId, Commandable>,
    connections: HashMap<DeviceId, usize>,
}

impl Hub {
    pub fn seed(&mut self, key: ChannelKey, device: DeviceId, time: i64, value: Value) {
        let channel = self.channels.entry(key).or_default();
        if channel.latest.is_none() {
            channel.latest = Some(Reading { value, time, received_at: None, device, samples: 0, journey: None });
        }
    }

    pub fn accept(
        &mut self,
        link: &Arc<DeviceLink>,
        frame: &mut Frame,
        journey: Journey,
        is_live: bool,
        reported: &mut HashSet<ChannelKey>,
    ) -> Option<String> {
        let mut problems = Vec::new();
        let mut report = |key: &ChannelKey, problem: String| {
            if reported.len() >= 1024 {
                reported.clear();
            }
            if reported.insert(key.clone()) {
                problems.push(format!("{key}: {problem}"));
            }
        };
        let is_taken = |owner: DeviceId| format!("device {owner} is sending this channel already");

        frame.channels.retain(|key, definition| {
            if let Some(owner) = self.channels.get(key).and_then(|channel| channel.other_owner(link)) {
                report(key, is_taken(owner));
                return false;
            }
            if definition.data_type.is_some() {
                self.channels.entry(key.clone()).or_default().data_type = definition.data_type;
            }
            true
        });

        let received_at = Instant::now();
        let reading = |time: &i64, value: &Value, samples: u64| Reading {
            value: value.clone(),
            time: *time,
            received_at: is_live.then_some(received_at),
            device: link.device,
            samples,
            journey: is_live.then_some(journey),
        };
        frame.values.retain(|key, values| {
            if let Some(channel) = self.channels.get(key) {
                if let Some(owner) = channel.other_owner(link) {
                    report(key, is_taken(owner));
                    return false;
                }
                let wrong = channel.data_type.and_then(|data_type| Some((data_type, values.iter().find(|value| !value.fits(data_type))?)));
                if let Some((data_type, value)) = wrong {
                    let start: String = value.to_string().chars().take(50).collect();
                    report(key, format!("'{start}' is not a valid {data_type}"));
                    return false;
                }
            }
            let channel = self.channels.entry(key.clone()).or_default();
            if is_live {
                let count = frame.times.len().min(values.len());
                if count > 0 {
                    if channel.viewers.is_empty() {
                        channel.samples = channel.samples.saturating_add(u64::try_from(count).unwrap_or(u64::MAX));
                        if let Some((time, value)) = frame.times.last().zip(values.last()) {
                            channel.latest = Some(reading(time, value, channel.samples));
                        }
                    } else {
                        let readings: Vec<Reading> = frame
                            .times
                            .iter()
                            .zip(values)
                            .map(|(time, value)| {
                                channel.samples = channel.samples.saturating_add(1);
                                reading(time, value, channel.samples)
                            })
                            .collect();
                        for viewer in &channel.viewers {
                            viewer.add_readings(key, &readings);
                        }
                        channel.latest = readings.into_iter().last();
                    }
                    if !channel.owner.as_ref().is_some_and(|owner| Arc::ptr_eq(owner, link)) {
                        channel.owner = Some(Arc::clone(link));
                    }
                }
            } else if let Some((time, value)) = frame.times.last().zip(values.last())
                && channel.latest.as_ref().is_none_or(|latest| *time > latest.time)
            {
                channel.latest = Some(reading(time, value, channel.samples));
            }
            true
        });
        (!problems.is_empty()).then(|| problems.join("; "))
    }

    pub fn show(&mut self, viewer: &Arc<Viewer>, before: &HashSet<ChannelKey>, after: &HashSet<ChannelKey>) {
        for key in before {
            if let Entry::Occupied(mut entry) = self.channels.entry(key.clone()) {
                let channel = entry.get_mut();
                channel.viewers.retain(|other| !Arc::ptr_eq(other, viewer));
                if channel.is_unused() {
                    entry.remove();
                }
            }
        }
        let mut waiting = viewer.take_changes();
        let mut changes = HashMap::new();
        for key in after {
            let channel = self.channels.entry(key.clone()).or_default();
            channel.viewers.push(Arc::clone(viewer));
            let latest = || channel.latest.as_ref().map(|reading| Change::new(Reading { journey: None, ..reading.clone() }));
            if let Some(change) = waiting.remove(key).or_else(latest) {
                changes.insert(key.clone(), change);
            }
        }
        *lock(&viewer.changes) = changes;
        viewer.has_changes.notify_one();
    }

    pub fn forget_values(&mut self, is_deleted: impl Fn(DeviceId, &ChannelKey) -> bool) {
        self.channels.retain(|key, channel| {
            let is_open = channel.owner.as_ref().is_some_and(|link| link.is_open());
            if !is_open {
                channel.latest.take_if(|reading| is_deleted(reading.device, key));
                if channel.latest.is_none() {
                    channel.owner = None;
                }
            }
            !channel.is_unused()
        });
    }

    pub fn forget_channels(&mut self, keys: &[String]) {
        for key in keys {
            if let Some(channel) = self.channels.get_mut(key.as_str()) {
                (channel.latest, channel.owner, channel.data_type) = (None, None, None);
                if channel.is_unused() {
                    self.channels.remove(key.as_str());
                }
            }
        }
    }

    pub fn user_of(&self, node_type: NodeType, key: &str) -> Option<DeviceId> {
        if node_type == NodeType::Device {
            return DeviceId::parse(key).filter(|device| self.connections.get(device).is_some_and(|count| *count > 0));
        }
        let sender = self.channels.get(key).and_then(|channel| channel.owner.as_ref()).filter(|link| link.is_open());
        let taker = || self.commandable.values().find(|other| other.commands.contains_key(key)).map(|other| &other.link);
        sender.or_else(taker).map(|link| link.device)
    }

    pub fn expect_device(&mut self, device: DeviceId) {
        self.connections.entry(device).or_default();
    }

    pub fn devices(&self) -> Vec<(DeviceId, bool)> {
        self.connections.iter().map(|(device, count)| (*device, *count > 0)).collect()
    }

    pub fn forget_disconnected(&mut self, removed: impl Fn(DeviceId) -> bool) {
        self.connections.retain(|id, count| *count > 0 || !removed(*id));
    }

    pub fn join(&mut self, link: &DeviceLink) {
        *self.connections.entry(link.device).or_default() += 1;
    }

    pub fn leave(&mut self, link: &Arc<DeviceLink>) {
        link.close();
        if let Some(count) = self.connections.get_mut(&link.device) {
            *count = count.saturating_sub(1);
        }
        if self.commandable.get(&link.device).is_some_and(|commandable| Arc::ptr_eq(&commandable.link, link)) {
            self.commandable.remove(&link.device);
        }
        self.channels.retain(|_, channel| {
            if channel.owner.as_ref().is_some_and(|owner| Arc::ptr_eq(owner, link)) {
                channel.owner = None;
            }
            !channel.is_unused()
        });
    }

    pub fn accept_commands(&mut self, link: &Arc<DeviceLink>, commands: Commands) {
        self.commandable.insert(link.device, Commandable { link: Arc::clone(link), commands });
    }

    pub fn commandable(&self, device: DeviceId, command: &ChannelKey) -> Option<(Arc<DeviceLink>, Option<DataType>)> {
        self.commandable.get(&device).map(|commandable| (Arc::clone(&commandable.link), commandable.commands.get(command).copied()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_viewer_gets_the_lowest_and_highest_value_in_between() {
        let device = DeviceId::parse("1000000001").unwrap();
        let reading =
            |time: i64, value: Value| Reading { value, time, received_at: Some(Instant::now()), device, samples: 0, journey: None };
        let mut change = Change::new(reading(0, Value::Number(5.0)));
        for (time, value) in [(1, 9.0), (2, 4.0), (3, 1.0), (4, 8.0), (5, 6.0)] {
            change.add(reading(time, Value::Number(value)));
        }
        change.add(reading(6, Value::Missing));
        change.add(reading(7, Value::Number(7.0)));
        let peaks: Vec<(i64, Value)> = change.peaks.iter().map(|peak| (peak.time, peak.value.clone())).collect();
        assert_eq!(peaks, [(1, Value::Number(9.0)), (3, Value::Number(1.0))]);
        assert_eq!(change.newest.time, 7);
    }

    #[test]
    fn choosing_other_channels_keeps_the_peaks() {
        let (outbox, _outgoing) = mpsc::channel(1);
        let link = Arc::new(DeviceLink::new(DeviceId::parse("1000000001").unwrap(), String::new(), outbox));
        let (mut hub, viewer, key) = (Hub::default(), Arc::new(Viewer::default()), ChannelKey::parse("a").unwrap());
        let (one, two) = (HashSet::from([key.clone()]), HashSet::from([key.clone(), ChannelKey::parse("b").unwrap()]));
        hub.show(&viewer, &HashSet::new(), &one);
        for (seq, value) in [(0, 1.0), (1, 9.0), (2, 1.0)] {
            let values = HashMap::from([(key.clone(), vec![Value::Number(value)])]);
            let mut frame = Frame {
                seq,
                refused: 0,
                replay: false,
                journal_position: 0,
                sent: None,
                times: vec![seq],
                values,
                channels: HashMap::new(),
            };
            hub.accept(&link, &mut frame, Journey::default(), true, &mut HashSet::new());
        }
        hub.show(&viewer, &one, &two);
        let changes = viewer.take_changes();
        assert!(changes[&key].peaks.iter().any(|peak| peak.value == Value::Number(9.0)));
        assert_eq!((changes[&key].newest.samples, changes[&key].newest.journey), (3, Some(Journey::default())));
        hub.show(&viewer, &two, &one);
        let shown_again = viewer.take_changes();
        assert_eq!((&shown_again[&key].newest.value, shown_again[&key].newest.journey), (&Value::Number(1.0), None));
    }

    #[test]
    fn discarded_connections_do_not_accumulate() {
        let mut hub = Hub::default();
        let (outbox, _) = mpsc::channel(1);
        let device = DeviceId::parse("1000000001").unwrap();
        let link = Arc::new(DeviceLink::new(device, String::new(), outbox));
        hub.join(&link);
        hub.forget_disconnected(|_| true);
        assert_eq!(hub.devices(), [(device, true)]);
        hub.leave(&link);
        hub.forget_disconnected(|_| false);
        assert_eq!(hub.devices(), [(device, false)]);
        hub.forget_disconnected(|_| true);
        assert!(hub.devices().is_empty());
    }

    #[test]
    fn a_result_after_the_connection_closed_is_never_expected() {
        let (outbox, _outgoing) = mpsc::channel(1);
        let link = DeviceLink::new(DeviceId::parse("1000000001").unwrap(), String::new(), outbox);
        let mut result = link.expect_result(Uuid::nil()).unwrap();
        link.close();
        assert!(result.try_recv().is_err());
        assert!(link.expect_result(Uuid::nil()).is_none());
    }

    #[test]
    fn live_batches_track_sample_counts_without_viewers_and_keep_peaks_with_viewers() {
        let (outbox, _outgoing) = mpsc::channel(1);
        let link = Arc::new(DeviceLink::new(DeviceId::parse("1000000001").unwrap(), String::new(), outbox));
        let (mut hub, viewer) = (Hub::default(), Arc::new(Viewer::default()));
        let key = ChannelKey::parse("p_lox").unwrap();

        let mut frame = Frame {
            seq: 1,
            refused: 0,
            replay: false,
            journal_position: 0,
            sent: None,
            times: vec![10, 20, 30],
            values: HashMap::from([(key.clone(), vec![Value::Number(1.0), Value::Number(9.0), Value::Number(3.0)])]),
            channels: HashMap::new(),
        };
        assert_eq!(hub.accept(&link, &mut frame, Journey::default(), true, &mut HashSet::new()), None);

        let watched = HashSet::from([key.clone()]);
        hub.show(&viewer, &HashSet::new(), &watched);
        let initial = viewer.take_changes();
        assert_eq!((&initial[&key].newest.value, initial[&key].newest.samples), (&Value::Number(3.0), 3));

        let mut batch = Frame {
            seq: 2,
            refused: 0,
            replay: false,
            journal_position: 0,
            sent: None,
            times: vec![40, 50, 60, 70],
            values: HashMap::from([(key.clone(), vec![Value::Number(2.0), Value::Number(12.0), Value::Number(0.5), Value::Number(5.0)])]),
            channels: HashMap::new(),
        };
        assert_eq!(hub.accept(&link, &mut batch, Journey::default(), true, &mut HashSet::new()), None);
        let changes = viewer.take_changes();
        let peaks: Vec<Value> = changes[&key].peaks.iter().map(|peak| peak.value.clone()).collect();
        assert_eq!(peaks, [Value::Number(12.0), Value::Number(0.5)]);
        assert_eq!((&changes[&key].newest.value, changes[&key].newest.samples), (&Value::Number(5.0), 7));
    }
}
