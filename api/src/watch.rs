use std::time::Duration;

use chrono::Utc;
use tokio::time;

use crate::{App, Shared, clock, events::PRAXIS, lock, rules::Level};

const INTERVAL: Duration = Duration::from_secs(1);
const START: Duration = Duration::from_secs(5);

pub async fn run(app: Shared) {
    time::sleep(START).await;
    loop {
        app.recorder.check_database(&app.pools.background).await;
        check(&app);
        time::sleep(INTERVAL).await;
    }
}

fn check(app: &App) {
    let now = Utc::now();
    let catalog = app.catalog.get();
    let is_storing = app.recorder.is_storing();
    let can_forget = app.recorder.queued_samples() == 0 && !app.catalog.is_stale();
    let devices = {
        let mut hub = lock(&app.hub);
        let devices = hub.devices();
        if can_forget {
            hub.forget_disconnected(|id| !catalog.devices.contains_key(&id));
        }
        devices
    };
    let mut events = lock(&app.events);
    app.journal.retry();
    if app.journal.is_durable() {
        events.end("journal", now);
    } else {
        events.start("journal", None, PRAXIS, Level::Critical, "Praxis cannot save all command and event records on disk".into(), now);
    }
    if app.journal.is_delayed() {
        let text = "The database does not accept command and event records. Praxis keeps them on disk";
        events.start("journal_delivery", None, PRAXIS, Level::Critical, text.into(), now);
    } else {
        events.end("journal_delivery", now);
    }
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
        if can_forget && !is_connected && device.is_none() {
            events.forget_device(id);
        }
        if is_ignored {
            events.end(&clock::event_key(id), now);
        }
    }
    events.update_systems(&catalog);
}
