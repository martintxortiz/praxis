use std::time::{Duration, Instant};

use chrono::Utc;

use crate::{App, events::PRAXIS, journal::Record, lock, protocol::DeviceId, rules::Level};

const WINDOW: Duration = Duration::from_secs(5);
const CHANGE_MS: f64 = 100.0;
const WARN_MS: f64 = 1000.0;

pub fn event_key(device: DeviceId) -> String {
    format!("clock:{device}")
}

pub struct ClockWatch {
    device: DeviceId,
    furthest_ahead: Option<i64>,
    window_start: Instant,
    recorded_ms: Option<f64>,
}

impl ClockWatch {
    pub fn new(device: DeviceId) -> Self {
        Self { device, furthest_ahead: None, window_start: Instant::now(), recorded_ms: None }
    }

    pub fn add(&mut self, app: &App, measured_at: i64) {
        let ahead = measured_at.saturating_sub(Utc::now().timestamp_nanos_opt().unwrap_or(i64::MAX));
        self.furthest_ahead = self.furthest_ahead.max(Some(ahead));
        if self.window_start.elapsed() >= WINDOW {
            self.record(app);
            self.window_start = Instant::now();
        }
    }

    pub fn stop(&mut self, app: &App) {
        if self.recorded_ms.is_none() {
            self.record(app);
        }
    }

    fn record(&mut self, app: &App) {
        let Some(ahead) = self.furthest_ahead.take() else { return };
        let offset_ms = ahead as f64 / 1_000_000.0;
        if self.recorded_ms.is_some_and(|recorded| (offset_ms - recorded).abs() < CHANGE_MS) {
            return;
        }
        self.recorded_ms = Some(offset_ms);
        let now = Utc::now();
        app.journal.write(Record::ClockOffset { device: self.device, measured_at: now, offset_ms });
        let key = event_key(self.device);
        if offset_ms.abs() >= WARN_MS {
            tracing::warn!("The clock of device {} is off by {:.1} seconds", self.device, offset_ms / 1000.0);
            let text =
                format!("The clock of {} is off by more than {} second", app.catalog.get().device_name(self.device), WARN_MS / 1000.0);
            lock(&app.events).start(&key, Some(self.device), PRAXIS, Level::Warning, text, now);
        } else {
            lock(&app.events).end(&key, now);
        }
    }
}
