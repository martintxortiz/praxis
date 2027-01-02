use std::{
    collections::{HashMap, HashSet, VecDeque},
    fs::{self, File},
    io::{self, Read, Seek, SeekFrom, Write},
    sync::{Arc, Mutex},
};

use chrono::Utc;
use serde::{Deserialize, Serialize};
use tokio::sync::Notify;
use uuid::Uuid;

use crate::{
    hub::DeviceLink,
    lock,
    protocol::{Commands, DeviceId, Frame, Value},
    rules::{DAY_NS, MAX_BATCH_SPAN_NS},
};

const MEMORY_BYTES: usize = 250_000_000;
const SEGMENT_BYTES: u64 = 16 * 1024 * 1024;
const BATCH_BYTES: usize = 16 * 1024 * 1024;
const BATCH_SAMPLES: usize = 20_000;
// A transaction must fit a full frame even when its first and last samples fall on different days.
const BATCH_DAYS: usize = (MAX_BATCH_SPAN_NS / DAY_NS + 1) as usize;

#[derive(Serialize, Deserialize)]
pub(super) enum Message {
    Frame(Frame),
    Commands(Commands),
}

impl Message {
    pub fn samples(&self) -> usize {
        match self {
            Self::Frame(frame) => frame.samples(),
            Self::Commands(_) => 0,
        }
    }

    fn bytes(&self) -> usize {
        500 + match self {
            Self::Frame(frame) => {
                let columns = frame.values.iter().map(|(key, values)| {
                    let texts: usize = values.iter().filter_map(Value::text).map(str::len).sum();
                    150 + key.as_str().len() + size_of_val(values.as_slice()) + texts
                });
                columns.sum::<usize>() + size_of_val(frame.times.as_slice()) + frame.channels.len() * 1200
            }
            Self::Commands(commands) => commands.keys().map(|key| 150 + key.as_str().len()).sum(),
        }
    }
}

pub(super) struct Queued {
    pub link: Arc<DeviceLink>,
    pub message: Message,
}

// This file holds unacknowledged frames only. The device retains its copy until PostgreSQL commits.
// Unlink on open so a killed process leaves no stale queue. A segment holds a single connection.
struct Segment {
    file: File,
    link: Arc<DeviceLink>,
    read: u64,
    written: u64,
    samples: usize,
}

impl Segment {
    fn new(link: Arc<DeviceLink>) -> io::Result<Self> {
        let path = std::env::temp_dir().join(format!("praxis-{}", Uuid::new_v4()));
        let file = File::options().create_new(true).read(true).write(true).open(&path)?;
        fs::remove_file(path)?;
        Ok(Self { file, link, read: 0, written: 0, samples: 0 })
    }

    fn append(&mut self, message: &Message) -> io::Result<()> {
        let data = serde_json::to_vec(message)?;
        let size = u32::try_from(data.len()).map_err(io::Error::other)?;
        self.file.seek(SeekFrom::Start(self.written))?;
        self.file.write_all(&size.to_le_bytes())?;
        self.file.write_all(&data)?;
        self.written += u64::from(size) + 4;
        self.samples += message.samples();
        Ok(())
    }

    fn next(&mut self) -> io::Result<Queued> {
        self.file.seek(SeekFrom::Start(self.read))?;
        let mut size = [0; 4];
        self.file.read_exact(&mut size)?;
        let length = u64::from(u32::from_le_bytes(size));
        if length + 4 > self.written - self.read {
            return Err(io::Error::other("incomplete telemetry record"));
        }
        let mut bytes = vec![0; length as usize];
        self.file.read_exact(&mut bytes)?;
        let message: Message = serde_json::from_slice(&bytes)?;
        self.read += length + 4;
        self.samples -= message.samples();
        Ok(Queued { link: Arc::clone(&self.link), message })
    }
}

enum Entry {
    Memory(Queued, usize),
    Disk(Segment),
}

#[derive(Default)]
struct Backlog {
    waiting: HashMap<DeviceId, VecDeque<Entry>>,
    order: VecDeque<DeviceId>,
    bytes: usize,
    lost: usize,
}

impl Backlog {
    fn push(&mut self, link: &Arc<DeviceLink>, message: Message, limit: usize) -> io::Result<()> {
        // A cumulative acknowledgement must never cross an unreadable record.
        if *link.storage_error.borrow() {
            return Err(io::Error::other("the connection has an unreadable telemetry record"));
        }
        if let Some(Entry::Disk(segment)) = self.waiting.get_mut(&link.device).and_then(|queue| queue.back_mut())
            && Arc::ptr_eq(&segment.link, link)
            && segment.written < SEGMENT_BYTES
        {
            return segment.append(&message);
        }
        let bytes = message.bytes();
        let entry = if self.bytes + bytes <= limit {
            self.bytes += bytes;
            Entry::Memory(Queued { link: Arc::clone(link), message }, bytes)
        } else {
            let mut segment = Segment::new(Arc::clone(link))?;
            segment.append(&message)?;
            Entry::Disk(segment)
        };
        let queue = self.waiting.entry(link.device).or_default();
        if queue.is_empty() {
            self.order.push_back(link.device);
        }
        queue.push_back(entry);
        Ok(())
    }

    // One turn per device. A long backfill cannot put all the live devices behind thousands of transactions.
    fn pop(&mut self) -> Option<Queued> {
        let device = self.order.pop_front()?;
        let queue = self.waiting.get_mut(&device)?;
        let queued = match queue.pop_front()? {
            Entry::Memory(queued, bytes) => {
                self.bytes -= bytes;
                queued
            }
            Entry::Disk(mut segment) => match segment.next() {
                Ok(queued) => {
                    if segment.read < segment.written {
                        queue.push_front(Entry::Disk(segment));
                    }
                    queued
                }
                Err(error) => {
                    tracing::error!("Could not read the temporary telemetry file of device {device}: {error}");
                    segment.link.storage_error.send_replace(true);
                    queue.retain(|entry| match entry {
                        Entry::Memory(queued, bytes) if Arc::ptr_eq(&queued.link, &segment.link) => {
                            self.bytes -= bytes;
                            segment.samples += queued.message.samples();
                            false
                        }
                        Entry::Disk(other) if Arc::ptr_eq(&other.link, &segment.link) => {
                            segment.samples += other.samples;
                            false
                        }
                        _ => true,
                    });
                    self.lost += segment.samples;
                    if queue.is_empty() {
                        self.waiting.remove(&device);
                    } else {
                        self.order.push_back(device);
                    }
                    return None;
                }
            },
        };
        if queue.is_empty() {
            self.waiting.remove(&device);
        } else {
            if queue.capacity() > 1024 && queue.len() < queue.capacity() / 4 {
                queue.shrink_to_fit();
            }
            self.order.push_back(device);
        }
        Some(queued)
    }
}

#[derive(Default)]
pub(super) struct Queue {
    backlog: Mutex<Backlog>,
    ready: Notify,
}

pub(super) struct Batch {
    pub messages: Vec<Queued>,
    pub samples: usize,
    pub distant: bool,
}

impl Queue {
    pub fn push(&self, link: &Arc<DeviceLink>, message: Message) -> io::Result<()> {
        lock(&self.backlog).push(link, message, MEMORY_BYTES)?;
        self.ready.notify_one();
        Ok(())
    }

    pub async fn next_batch(&self, pending: &mut Option<Queued>, count: &std::sync::atomic::AtomicUsize) -> Batch {
        let mut batch = Batch { messages: Vec::new(), samples: 0, distant: false };
        let mut days = HashSet::new();
        let mut bytes = 0;
        let today = Utc::now().timestamp() / 86_400;
        loop {
            let queued = pending.take().or_else(|| {
                let mut backlog = lock(&self.backlog);
                let next = backlog.pop();
                if backlog.lost > 0 {
                    count.fetch_sub(std::mem::take(&mut backlog.lost), std::sync::atomic::Ordering::Relaxed);
                    self.ready.notify_one();
                }
                next
            });
            let Some(queued) = queued else {
                if !batch.messages.is_empty() {
                    break;
                }
                self.ready.notified().await;
                continue;
            };
            if let Message::Frame(frame) = &queued.message
                && !frame.values.is_empty()
            {
                let first = frame.start() / DAY_NS;
                let last = frame.end() / DAY_NS;
                let distant = last < today - 180 || first > today + 180;
                days.extend(first..=last);
                if days.len() > BATCH_DAYS || (batch.samples > 0 && batch.distant != distant) {
                    *pending = Some(queued);
                    break;
                }
                batch.distant = distant;
            }
            batch.samples += queued.message.samples();
            bytes += queued.message.bytes();
            batch.messages.push(queued);
            if batch.samples >= BATCH_SAMPLES || bytes >= BATCH_BYTES || batch.messages.len() >= BATCH_SAMPLES {
                break;
            }
        }
        batch
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        protocol::{ChannelKey, Message as Input},
        rules::DataType,
    };
    use tokio::sync::mpsc;

    fn link(id: &str) -> Arc<DeviceLink> {
        let (sender, _) = mpsc::channel(1);
        Arc::new(DeviceLink::new(DeviceId::parse(id).unwrap(), "run".into(), sender))
    }

    fn frame(seq: i64) -> Message {
        let json = format!(r#"{{"seq":{seq},"times":[1000,2000],"columns":{{"k":[null,0.1],"text":["a","b"]}}}}"#);
        let Input::Frame(frame) = Input::parse(&json).unwrap() else { panic!("expected a frame") };
        Message::Frame(frame)
    }

    #[test]
    fn a_full_queue_preserves_frames_and_commands_without_a_reconnect() {
        let mut queue = Backlog::default();
        let link = link("1000000001");
        let commands = Commands::from([(ChannelKey::parse("valve").unwrap(), DataType::Bool)]);
        let limit = frame(0).bytes();
        queue.push(&link, frame(0), limit).unwrap();
        for seq in 1..100 {
            queue.push(&link, frame(seq), limit).unwrap();
        }
        queue.push(&link, Message::Commands(commands.clone()), limit).unwrap();
        assert_eq!(queue.bytes, limit);
        assert_eq!(queue.waiting[&link.device].len(), 2);
        for seq in 0..100 {
            let item = queue.pop().unwrap();
            assert!(Arc::ptr_eq(&item.link, &link));
            let Message::Frame(frame) = item.message else { panic!("expected a frame") };
            assert_eq!(frame.seq, seq);
            assert_eq!(frame.values["k"], [Value::Missing, Value::Number(0.1)]);
            assert_eq!(frame.values["text"][1].text(), Some("b"));
            assert!(link.stored.borrow().is_none());
        }
        let Message::Commands(found) = queue.pop().unwrap().message else { panic!("expected commands") };
        assert_eq!(commands, found);
        assert_eq!((queue.bytes, queue.lost, queue.waiting.len(), queue.order.len()), (0, 0, 0, 0));
    }

    #[test]
    fn a_read_error_stops_acknowledgements_only_for_the_broken_connection() {
        let mut queue = Backlog::default();
        let broken = link("1000000001");
        let next = link("1000000001");
        queue.push(&broken, frame(0), 0).unwrap();
        let Entry::Disk(segment) = &queue.waiting[&broken.device][0] else { panic!("expected a segment") };
        segment.file.set_len(0).unwrap();
        queue.push(&next, frame(0), 0).unwrap();
        assert!(queue.pop().is_none());
        assert_eq!(queue.lost, 4);
        assert!(queue.push(&broken, frame(1), MEMORY_BYTES).is_err());
        assert!(Arc::ptr_eq(&queue.pop().unwrap().link, &next));
    }

    #[test]
    fn a_device_with_a_backlog_does_not_delay_other_devices() {
        let mut queue = Backlog::default();
        let busy = link("1000000001");
        let live = link("1000000002");
        for seq in 0..50 {
            queue.push(&busy, frame(seq), 0).unwrap();
        }
        queue.push(&live, frame(0), MEMORY_BYTES).unwrap();
        assert_eq!(queue.pop().unwrap().link.device, busy.device);
        assert_eq!(queue.pop().unwrap().link.device, live.device);
        assert_eq!(queue.pop().unwrap().link.device, busy.device);
    }
}
