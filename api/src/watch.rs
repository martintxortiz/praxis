use std::time::Duration;

use chrono::Utc;
use tokio::time;

use crate::{App, Shared, clock, events::PRAXIS, lock, rules::Level};

const INTERVAL: Duration = Duration::from_secs(1);
const START: Duration = Duration::from_secs(5);

pub async fn run(app: Shared) {
    time::sleep(START).await;
    loop {
        check(&app);
        time::sleep(INTERVAL).await;
    }
}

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
    events.update_systems(&catalog);
}
