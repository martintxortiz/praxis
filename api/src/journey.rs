use std::{
    sync::Mutex,
    time::{Duration, Instant},
};

use serde::Serialize;

use crate::lock;

const PING_INTERVAL: Duration = Duration::from_secs(1);
const PING_TIMEOUT: Duration = Duration::from_secs(5);
const WINDOW: Duration = Duration::from_secs(5);

pub fn milliseconds(nanoseconds: i64) -> f64 {
    (nanoseconds / 1000) as f64 / 1000.0
}

fn nanoseconds(duration: Duration) -> i64 {
    i64::try_from(duration.as_nanos()).unwrap_or(i64::MAX)
}

#[derive(Default)]
struct Ping {
    sent_at: Option<Instant>,
    is_waiting: bool,
    round_trip: Option<Duration>,
}

/// Measures the round trip of a WebSocket. Browsers and libraries answer a ping by themselves.
#[derive(Default)]
pub struct RoundTrip(Mutex<Ping>);

impl RoundTrip {
    /// Whether the caller has to send a ping now. Only one is on its way at a time, so that an answer always belongs to the last one.
    pub fn start(&self) -> bool {
        let mut ping = lock(&self.0);
        let timed_out = ping.is_waiting && ping.sent_at.is_some_and(|sent_at| sent_at.elapsed() >= PING_TIMEOUT);
        let is_due = timed_out || (!ping.is_waiting && ping.sent_at.is_none_or(|sent_at| sent_at.elapsed() >= PING_INTERVAL));
        if is_due {
            (ping.sent_at, ping.is_waiting) = (Some(Instant::now()), true);
        }
        is_due
    }

    pub fn finish(&self) -> Option<Duration> {
        let mut ping = lock(&self.0);
        if !ping.is_waiting {
            return None;
        }
        ping.is_waiting = false;
        ping.round_trip = ping.sent_at.map(|sent_at| sent_at.elapsed());
        ping.round_trip
    }

    pub fn one_way_ms(&self) -> Option<f64> {
        lock(&self.0).round_trip.map(|round_trip| milliseconds(nanoseconds(round_trip) / 2))
    }
}

/// The lowest value of the last two windows.
struct Lowest {
    current: Option<i64>,
    previous: Option<i64>,
    since: Instant,
}

impl Lowest {
    fn new() -> Self {
        Self { current: None, previous: None, since: Instant::now() }
    }

    fn add(&mut self, value: i64) {
        if self.since.elapsed() >= WINDOW {
            (self.previous, self.since) = (self.current.take(), Instant::now());
        }
        self.current = Some(self.current.map_or(value, |lowest| lowest.min(value)));
    }

    fn get(&self) -> Option<i64> {
        self.current.into_iter().chain(self.previous).min()
    }
}

/// The way of a frame to the API, in milliseconds. `clock_ms` is how far the clock of the device is ahead.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize)]
pub struct Journey {
    #[serde(rename = "inDevice")]
    in_device_ms: Option<f64>,
    #[serde(rename = "toApi")]
    to_api_ms: Option<f64>,
    #[serde(rename = "clock")]
    clock_ms: Option<f64>,
}

/// The clocks of a device and the API differ, so their times cannot be compared directly. The fastest frame takes half of the
/// fastest round trip. Every other frame took as much longer as it came later than that one.
pub struct Transit {
    apart: Lowest,
    round_trip: Lowest,
}

impl Transit {
    pub fn new() -> Self {
        Self { apart: Lowest::new(), round_trip: Lowest::new() }
    }

    pub fn add_round_trip(&mut self, round_trip: Duration) {
        self.round_trip.add(nanoseconds(round_trip));
    }

    pub fn add(&mut self, measured_at: i64, sent_at: Option<i64>, received_at: i64) -> Journey {
        let Some(sent_at) = sent_at else { return Journey::default() };
        let apart = received_at.saturating_sub(sent_at);
        self.apart.add(apart);
        let fastest = self.apart.get().zip(self.round_trip.get()).map(|(lowest, round_trip)| (lowest, round_trip / 2));
        Journey {
            in_device_ms: Some(milliseconds(sent_at.saturating_sub(measured_at))),
            to_api_ms: fastest.map(|(lowest, one_way)| milliseconds(apart.saturating_sub(lowest).saturating_add(one_way))),
            clock_ms: fastest.map(|(lowest, one_way)| milliseconds(one_way.saturating_sub(lowest))),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const MS: i64 = 1_000_000;

    #[test]
    fn the_clock_of_a_device_does_not_change_its_latency() {
        for ahead in [0, 3000, -3000] {
            let mut transit = Transit::new();
            assert_eq!(transit.add(0, Some(0), 0).to_api_ms, None);
            transit = Transit::new();
            transit.add_round_trip(Duration::from_millis(30));
            transit.add_round_trip(Duration::from_millis(20));
            let mut send = |sent: i64, latency: i64| transit.add((sent + ahead - 5) * MS, Some((sent + ahead) * MS), (sent + latency) * MS);
            send(1000, 10);
            let expected = Journey { in_device_ms: Some(5.0), to_api_ms: Some(45.0), clock_ms: Some(ahead as f64) };
            assert_eq!(send(1100, 45), expected);
        }
    }

    #[test]
    fn a_device_that_does_not_say_when_it_sent_has_no_latency() {
        assert_eq!(Transit::new().add(1, None, 2), Journey::default());
    }

    #[test]
    fn an_answer_without_a_ping_is_ignored() {
        let round_trip = RoundTrip::default();
        assert_eq!(round_trip.finish(), None);
        assert!(round_trip.start());
        assert!(!round_trip.start());
        assert!(round_trip.finish().is_some());
        assert_eq!(round_trip.finish(), None);
        assert!(round_trip.one_way_ms().is_some());
    }
}
