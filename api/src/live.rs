use std::{
    collections::{HashMap, HashSet},
    sync::Arc,
    time::Duration,
};

use axum::{
    Extension,
    body::Bytes,
    extract::{
        State,
        ws::{Message as Packet, WebSocket, WebSocketUpgrade},
    },
    http::{HeaderMap, StatusCode, header},
    response::Response,
};
use futures_util::{
    SinkExt, StreamExt,
    stream::{SplitSink, SplitStream},
};
use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;
use tokio::{
    sync::watch,
    time::{self, Instant},
};

use crate::{
    App, SILENCE, Shared,
    auth::Login,
    http::{ApiError, ApiResult, is_own_page},
    hub::{Change, Reading, Viewer},
    journey::{Journey, milliseconds},
    lock,
    protocol::{ChannelKey, DeviceId, Value},
};

const HEARTBEAT: Duration = Duration::from_secs(1);
const INTERVAL: Duration = Duration::from_millis(20);
const MAX_PACKET_BYTES: usize = 16 * 1024 * 1024;
const MAX_SUBSCRIBED: usize = 50_000;

pub async fn live(
    State(app): State<Shared>,
    Extension(login): Extension<Login>,
    headers: HeaderMap,
    upgrade: WebSocketUpgrade,
) -> ApiResult<Response> {
    if !is_own_page(&headers) {
        tracing::warn!("Rejected a live connection from {:?}", headers.get(header::ORIGIN));
        return Err(ApiError::new(StatusCode::FORBIDDEN, "Only pages of Praxis can connect here"));
    }
    Ok(upgrade.max_message_size(MAX_PACKET_BYTES).on_upgrade(move |socket| serve(app, socket, login)))
}

async fn serve(app: Shared, socket: WebSocket, login: Login) {
    let viewer = Arc::new(Viewer::default());
    let (mut sink, mut stream) = socket.split();
    tokio::select! {
        () = receive_choices(&app, &viewer, &mut stream) => {}
        () = send_changes(&app, &viewer, &mut sink) => {}
        () = app.auth.until_refused(|access| access.has_login(&login)) => {}
    }
}

struct Choice<'a> {
    app: &'a App,
    viewer: &'a Arc<Viewer>,
    channels: HashSet<ChannelKey>,
}

impl Choice<'_> {
    fn replace(&mut self, channels: HashSet<ChannelKey>) {
        lock(&self.app.hub).show(self.viewer, &self.channels, &channels);
        self.channels = channels;
    }
}

impl Drop for Choice<'_> {
    fn drop(&mut self) {
        self.replace(HashSet::new());
    }
}

async fn receive_choices(app: &App, viewer: &Arc<Viewer>, stream: &mut SplitStream<WebSocket>) {
    #[derive(Deserialize)]
    struct Subscription {
        channels: Vec<String>,
        #[serde(default)]
        traced: Vec<String>,
    }
    let parse = |keys: &[String]| -> HashSet<ChannelKey> { keys.iter().filter_map(|key| ChannelKey::parse(key)).collect() };
    let mut choice = Choice { app, viewer, channels: HashSet::new() };
    while let Some(Ok(packet)) = stream.next().await {
        match packet {
            Packet::Text(text) => {
                let Ok(Subscription { channels, traced }) = serde_json::from_str(&text) else { return };
                if channels.len() > MAX_SUBSCRIBED || traced.len() > MAX_SUBSCRIBED {
                    return;
                }
                *lock(&viewer.traced) = parse(&traced);
                choice.replace(parse(&channels));
            }
            Packet::Pong(_) => {
                viewer.round_trip.finish();
            }
            Packet::Ping(_) => {}
            Packet::Binary(_) | Packet::Close(_) => return,
        }
    }
}

/// Where the time went between the measurement of a value and its arrival at the viewer, in milliseconds.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Trace {
    device: DeviceId,
    samples: u64,
    #[serde(flatten)]
    journey: Option<Journey>,
    in_api: Option<f64>,
    to_viewer: Option<f64>,
}

fn trace<'a>(viewer: &Viewer, changes: &'a HashMap<ChannelKey, Change>) -> HashMap<&'a ChannelKey, Trace> {
    if changes.is_empty() {
        return HashMap::new();
    }
    let traced = lock(&viewer.traced);
    if traced.is_empty() {
        return HashMap::new();
    }
    let to_viewer = viewer.round_trip.one_way_ms();
    let chosen = traced.iter().filter_map(|key| changes.get_key_value(key));
    let traces = chosen.map(|(key, Change { newest: Reading { device, samples, journey, received_at, .. }, .. })| {
        let in_api = journey.and_then(|_| received_at.map(|at| at.elapsed().as_secs_f64() * 1000.0));
        (key, Trace { device: *device, samples: *samples, journey: *journey, in_api, to_viewer })
    });
    traces.collect()
}

#[derive(Default, Serialize)]
struct LiveMessage<'a> {
    values: HashMap<&'a ChannelKey, &'a Value>,
    #[serde(skip_serializing_if = "HashMap::is_empty")]
    times: HashMap<&'a ChannelKey, f64>,
    #[serde(skip_serializing_if = "HashMap::is_empty")]
    ages: HashMap<&'a ChannelKey, u128>,
    #[serde(skip_serializing_if = "HashMap::is_empty")]
    peaks: HashMap<&'a ChannelKey, Vec<(f64, &'a Value)>>,
    #[serde(skip_serializing_if = "HashMap::is_empty")]
    traces: HashMap<&'a ChannelKey, Trace>,
    #[serde(rename = "treeChanged", skip_serializing_if = "std::ops::Not::not")]
    has_changed_tree: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    events: Option<&'a RawValue>,
    #[serde(skip_serializing_if = "Option::is_none")]
    systems: Option<&'a RawValue>,
}

async fn send(sink: &mut SplitSink<WebSocket, Packet>, packet: Packet) -> bool {
    matches!(time::timeout(SILENCE, sink.send(packet)).await, Ok(Ok(())))
}

async fn send_changes(app: &App, viewer: &Viewer, sink: &mut SplitSink<WebSocket, Packet>) {
    let mut tree_changed = app.tree_changed.subscribe();
    let mut events_changed = lock(&app.events).changed.subscribe();
    events_changed.mark_changed();
    let mut sent_at: Option<Instant> = None;
    loop {
        let is_traced = !lock(&viewer.traced).is_empty();
        if is_traced && viewer.round_trip.start() && !send(sink, Packet::Ping(Bytes::new())).await {
            return;
        }
        let changes = viewer.take_changes();
        let mut message = LiveMessage { has_changed_tree: take_change(&mut tree_changed), ..LiveMessage::default() };
        for (key, change) in &changes {
            message.values.insert(key, &change.newest.value);
            message.times.insert(key, milliseconds(change.newest.time));
            let age_ms = change.newest.age_ms();
            if age_ms >= HEARTBEAT.as_millis() || change.newest.journey.is_none() {
                message.ages.insert(key, age_ms);
            }
            if !change.peaks.is_empty() {
                message.peaks.insert(key, change.peaks.iter().map(|peak| (milliseconds(peak.time), &peak.value)).collect());
            }
        }
        let snapshot = if take_change(&mut events_changed) { lock(&app.events).snapshot().ok() } else { None };
        message.events = snapshot.as_deref().map(|snapshot| &*snapshot.events);
        message.systems = snapshot.as_deref().map(|snapshot| &*snapshot.systems);
        message.traces = trace(viewer, &changes);

        let is_heartbeat = sent_at.is_none_or(|sent_at| sent_at.elapsed() >= HEARTBEAT);
        if is_heartbeat || !changes.is_empty() || message.has_changed_tree || snapshot.is_some() {
            let Ok(json) = serde_json::to_string(&message) else { return };
            if !send(sink, Packet::Text(json.into())).await {
                return;
            }
            sent_at = Some(Instant::now());
            time::sleep(INTERVAL).await;
        }
        let heartbeat = sent_at.map_or_else(Instant::now, |sent_at| sent_at + HEARTBEAT);
        tokio::select! {
            () = viewer.has_changes.notified() => {}
            Ok(()) = wait_for(&mut tree_changed) => {}
            Ok(()) = wait_for(&mut events_changed) => {}
            () = time::sleep_until(heartbeat) => {}
        }
    }
}

fn take_change(changed: &mut watch::Receiver<()>) -> bool {
    let has_changed = changed.has_changed().unwrap_or(false);
    if has_changed {
        changed.mark_unchanged();
    }
    has_changed
}

async fn wait_for(changed: &mut watch::Receiver<()>) -> Result<(), watch::error::RecvError> {
    changed.changed().await?;
    changed.mark_changed();
    Ok(())
}
