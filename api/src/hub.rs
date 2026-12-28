//! The current value of every channel, and who is connected. Kept in memory, so the API has to run as a single process.

use std::{
    collections::{HashMap, HashSet, hash_map::Entry},
    mem,
    sync::{Arc, Mutex},
    time::Instant,
};

use serde::Serialize;
use tokio::sync::{Notify, mpsc, oneshot, watch};
use uuid::Uuid;

use crate::{
    lock,
    protocol::{ChannelKey, CommandResult, Commands, DeviceId, Frame, Value},
    rules::{DataType, NodeType},
};

/// A message for a device, besides the confirmations.
pub enum Outgoing {
    Error(String),
    /// Not sent anymore after `start_by`, because nobody expects the command to still happen then.
    Command {
        json: String,
        start_by: Instant,
    },
}

/// Commands that wait for a result, by ID.
type Pending = HashMap<Uuid, oneshot::Sender<CommandResult>>;

/// The last message of a device. The device knows when it sent that one, so it can tell how old a command is without comparing clocks.
#[derive(Serialize)]
pub struct LastMessage {
    /// How many messages arrived over this connection.
    messages: u64,
    /// How long ago the last one arrived.
    ms: u64,
}

/// One connection of a device.
pub struct DeviceLink {
    pub device: DeviceId,
    /// One run of the program on the device, in which `seq` counts up. Empty for older devices.
    pub session: String,
    pub outbox: mpsc::Sender<Outgoing>,
    /// Every frame up to this `seq` is in the database.
    pub stored: watch::Sender<Option<i64>>,
    /// How many messages arrived, and when the last one did.
    received: Mutex<(u64, Instant)>,
    /// Belongs to this connection, so a new one never repeats a command. None once the connection is closed.
    pending: Mutex<Option<Pending>>,
}

impl DeviceLink {
    pub fn new(device: DeviceId, session: String, outbox: mpsc::Sender<Outgoing>) -> Self {
        Self {
            device,
            session,
            outbox,
            stored: watch::Sender::new(None),
            received: Mutex::new((0, Instant::now())),
            pending: Mutex::new(Some(HashMap::new())),
        }
    }

    /// Call this for every text message, also for one that is not valid, because the device counts them too.
    pub fn count_message(&self) {
        let mut received = lock(&self.received);
        *received = (received.0.saturating_add(1), Instant::now());
    }

    /// What a command needs so that the device can tell its age.
    pub fn last_message(&self) -> LastMessage {
        let (messages, at) = *lock(&self.received);
        LastMessage { messages, ms: u64::try_from(at.elapsed().as_millis()).unwrap_or(u64::MAX) }
    }

    fn is_open(&self) -> bool {
        lock(&self.pending).is_some()
    }

    /// Whoever waits for a result learns that it will never come.
    fn close(&self) {
        lock(&self.pending).take();
    }

    /// Returns what receives the result of a command, or None when the connection is closed.
    pub fn expect_result(&self, command: Uuid) -> Option<oneshot::Receiver<CommandResult>> {
        let (sender, receiver) = oneshot::channel();
        lock(&self.pending).as_mut()?.insert(command, sender);
        Some(receiver)
    }

    /// Call this when nobody waits for the result anymore.
    pub fn forget_result(&self, command: Uuid) {
        if let Some(pending) = lock(&self.pending).as_mut() {
            pending.remove(&command);
        }
    }

    /// Passes a result to whoever waits for it. Returns it when nobody does.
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
    /// Unix nanoseconds, by the clock of the device.
    pub time: i64,
    /// By our own clock, because the one of the device can be wrong.
    pub received_at: Instant,
}

/// What happened to a channel since the last message to a viewer.
pub struct Change {
    pub newest: Reading,
    /// The lowest and highest number before the newest one, in the order they were measured.
    pub peaks: Vec<Reading>,
}

impl Change {
    fn new(newest: Reading) -> Self {
        Self { newest, peaks: Vec::new() }
    }

    /// Never keeps more than two peaks, so a short one is not lost and the memory has a limit.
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

/// One browser.
#[derive(Default)]
pub struct Viewer {
    changes: Mutex<HashMap<ChannelKey, Change>>,
    pub has_changes: Notify,
}

impl Viewer {
    fn add(&self, key: &ChannelKey, reading: &Reading) {
        match lock(&self.changes).entry(key.clone()) {
            Entry::Occupied(mut change) => change.get_mut().add(reading.clone()),
            Entry::Vacant(entry) => {
                entry.insert(Change::new(reading.clone()));
            }
        }
        self.has_changes.notify_one();
    }

    /// Everything since the last call.
    pub fn take_changes(&self) -> HashMap<ChannelKey, Change> {
        mem::take(&mut lock(&self.changes))
    }
}

#[derive(Default)]
struct Channel {
    /// Also after its device is gone. Viewers see by its age that it is stale.
    latest: Option<(Reading, Arc<DeviceLink>)>,
    /// What a device defined since the API started.
    data_type: Option<DataType>,
    viewers: Vec<Arc<Viewer>>,
}

impl Channel {
    /// The device that has this channel now, when it is not the one of this connection.
    fn other_owner(&self, link: &DeviceLink) -> Option<DeviceId> {
        let (_, owner) = self.latest.as_ref()?;
        (owner.device != link.device && owner.is_open()).then_some(owner.device)
    }

    /// Whether it only existed because someone looked at it.
    fn is_unused(&self) -> bool {
        self.viewers.is_empty() && self.latest.is_none() && self.data_type.is_none()
    }
}

/// A connected device that takes commands.
struct Commandable {
    link: Arc<DeviceLink>,
    commands: Commands,
}

#[derive(Default)]
pub struct Hub {
    channels: HashMap<ChannelKey, Channel>,
    commandable: HashMap<DeviceId, Commandable>,
    /// How many connections each device has. It stays at 0 when a device is gone, because it is expected to come back.
    connections: HashMap<DeviceId, usize>,
}

impl Hub {
    /// Handles the values of a frame: removes those that would make a channel wrong, and shows the others when they are live.
    ///
    /// Returns what was removed and why. `reported` has the channels of this connection that were in an earlier answer.
    pub fn accept(
        &mut self,
        link: &Arc<DeviceLink>,
        frame: &mut Frame,
        is_live: bool,
        reported: &mut HashSet<ChannelKey>,
    ) -> Option<String> {
        let mut problems = Vec::new();
        let mut report = |key: &ChannelKey, problem: String| {
            if reported.insert(key.clone()) {
                problems.push(format!("{key}: {problem}"));
            }
        };
        let is_taken = |owner: DeviceId| format!("device {owner} is sending this channel already");

        frame.channels.retain(|key, definition| {
            if let Some(owner) = self.channels.get(key).and_then(|channel| channel.other_owner(link)) {
                // Older values are from before the other device had the channel.
                if is_live {
                    report(key, is_taken(owner));
                }
                return false;
            }
            if definition.data_type.is_some() {
                self.channels.entry(key.clone()).or_default().data_type = definition.data_type;
            }
            true
        });

        let received_at = Instant::now();
        frame.values.retain(|key, value| {
            let channel = match self.channels.get_mut(key) {
                Some(channel) => channel,
                None if is_live => self.channels.entry(key.clone()).or_default(),
                None => return true,
            };
            if is_live && let Some(owner) = channel.other_owner(link) {
                report(key, is_taken(owner));
                return false;
            }
            if let Some(data_type) = channel.data_type.filter(|data_type| !value.fits(*data_type)) {
                let start: String = value.to_string().chars().take(50).collect();
                report(key, format!("'{start}' is not a valid {data_type}"));
                return false;
            }
            if is_live {
                let reading = Reading { value: value.clone(), time: frame.time, received_at };
                for viewer in &channel.viewers {
                    viewer.add(key, &reading);
                }
                channel.latest = Some((reading, Arc::clone(link)));
            }
            true
        });
        (!problems.is_empty()).then(|| problems.join("; "))
    }

    /// Replaces the channels of a viewer, and gives it the current value of all of them. Peaks that were not sent yet are kept.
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
            let latest = || channel.latest.as_ref().map(|(reading, _)| Change::new(reading.clone()));
            if let Some(change) = waiting.remove(key).or_else(latest) {
                changes.insert(key.clone(), change);
            }
        }
        *lock(&viewer.changes) = changes;
        viewer.has_changes.notify_one();
    }

    /// Forgets the last value of channels whose device is gone. A device that is connected still has its value.
    pub fn forget_values(&mut self, is_deleted: impl Fn(DeviceId, &ChannelKey) -> bool) {
        self.channels.retain(|key, channel| {
            channel.latest.take_if(|(_, link)| !link.is_open() && is_deleted(link.device, key));
            !channel.is_unused()
        });
    }

    /// Call this after these channels were removed from the tree, so that another device can define them differently.
    pub fn forget_channels(&mut self, keys: &[String]) {
        for key in keys {
            if let Some(channel) = self.channels.get_mut(key.as_str()) {
                (channel.latest, channel.data_type) = (None, None);
                if channel.is_unused() {
                    self.channels.remove(key.as_str());
                }
            }
        }
    }

    /// The connected device that has this channel, or is this device. It would add the node again at once.
    pub fn user_of(&self, node_type: NodeType, key: &str) -> Option<DeviceId> {
        if node_type == NodeType::Device {
            return DeviceId::parse(key).filter(|device| self.connections.get(device).is_some_and(|count| *count > 0));
        }
        let sender = self.channels.get(key).and_then(|channel| channel.latest.as_ref()).map(|(_, link)| link).filter(|link| link.is_open());
        let taker = || self.commandable.values().find(|other| other.commands.contains_key(key)).map(|other| &other.link);
        sender.or_else(taker).map(|link| link.device)
    }

    /// Every device that was ever connected is expected to be, also after a restart of the API.
    pub fn expect_device(&mut self, device: DeviceId) {
        self.connections.entry(device).or_default();
    }

    /// Whether each expected device is connected.
    pub fn devices(&self) -> Vec<(DeviceId, bool)> {
        self.connections.iter().map(|(device, count)| (*device, *count > 0)).collect()
    }

    /// Starts a connection. A device can have two for a moment, when it is back before the old one is known to be dead.
    pub fn join(&mut self, link: &DeviceLink) {
        *self.connections.entry(link.device).or_default() += 1;
    }

    /// Ends a connection. The commands of the device stay when a newer connection has replaced this one.
    pub fn leave(&mut self, link: &Arc<DeviceLink>) {
        link.close();
        if let Some(count) = self.connections.get_mut(&link.device) {
            *count = count.saturating_sub(1);
        }
        if self.commandable.get(&link.device).is_some_and(|commandable| Arc::ptr_eq(&commandable.link, link)) {
            self.commandable.remove(&link.device);
        }
    }

    /// Replaces the commands that a device takes.
    pub fn accept_commands(&mut self, link: &Arc<DeviceLink>, commands: Commands) {
        self.commandable.insert(link.device, Commandable { link: Arc::clone(link), commands });
    }

    /// The connection of a device that takes commands, and the type that it has for this one.
    pub fn commandable(&self, device: DeviceId, command: &ChannelKey) -> Option<(Arc<DeviceLink>, Option<DataType>)> {
        self.commandable.get(&device).map(|commandable| (Arc::clone(&commandable.link), commandable.commands.get(command).copied()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_viewer_gets_the_lowest_and_highest_value_in_between() {
        let reading = |time: i64, value: Value| Reading { value, time, received_at: Instant::now() };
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
            let values = HashMap::from([(key.clone(), Value::Number(value))]);
            hub.accept(&link, &mut Frame { seq, time: seq, values, channels: HashMap::new() }, true, &mut HashSet::new());
        }
        hub.show(&viewer, &one, &two);
        let changes = viewer.take_changes();
        assert!(changes[&key].peaks.iter().any(|peak| peak.value == Value::Number(9.0)));
        hub.show(&viewer, &two, &one);
        assert_eq!(viewer.take_changes()[&key].newest.value, Value::Number(1.0));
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
}
