//! Raises the alerts of Praxis itself.
//!
//! Compares every second what is wrong with the active alerts. Looking at the state itself, and not at changes of it, means that no
//! alert is missed or stays forever. A connection that is lost for less than a second can go unnoticed.

use std::time::Duration;

use chrono::Utc;
use tokio::time;

use crate::{App, Shared, clock, events::PRAXIS, lock, rules::Level};

/// How often everything is checked.
const INTERVAL: Duration = Duration::from_secs(1);
/// Devices need a moment to connect again after the API started.
const START: Duration = Duration::from_secs(5);

/// Checks everything until the API stops.
pub async fn run(app: Shared) {
    time::sleep(START).await;
    loop {
        check(&app);
        time::sleep(INTERVAL).await;
    }
}

/// Starts and ends the alerts for the database and for each device.
fn check(app: &App) {
    let now = Utc::now();
    let catalog = app.catalog.get();
    let is_storing = app.recorder.is_storing();
    let devices = lock(&app.hub).devices();
    let mut events = lock(&app.events);
    if is_storing {
        events.end("storing", now);
    } else {
        events.start("storing", None, PRAXIS, Level::Critical, "The database is not storing telemetry".into(), now);
    }
    for (id, is_connected) in devices {
        let key = format!("connection:{id}");
        let device = catalog.devices.get(&id);
        // Nobody misses one that is out of service. One that is not in the tree was removed, or never sent anything, such as with a
        // mistyped ID. Nobody could archive it to end its alerts.
        let is_ignored = device.is_none_or(|device| device.is_archived);
        if is_connected || is_ignored {
            events.end(&key, now);
        } else {
            events.start(&key, Some(id), PRAXIS, Level::Critical, format!("{} is not connected", catalog.device_name(id)), now);
        }
        if is_ignored {
            events.end(&clock::event_key(id), now);
        }
    }
    events.update_systems(&catalog); // a user may have archived a channel
}
