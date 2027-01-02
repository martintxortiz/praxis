use std::{
    collections::HashSet,
    sync::Arc,
    time::{Duration, Instant},
};

use axum::{
    body::Bytes,
    extract::{
        State,
        ws::{CloseFrame, Message as Packet, Utf8Bytes, WebSocket, WebSocketUpgrade, close_code},
    },
    http::{HeaderMap, StatusCode, header},
    response::Response,
};
use chrono::Utc;
use futures_util::{
    SinkExt, StreamExt,
    stream::{SplitSink, SplitStream},
};
use serde::{Deserialize, Serialize};
use tokio::{sync::mpsc, time};

use crate::{
    App, SILENCE, Shared,
    auth::{self, Hash},
    clock::ClockWatch,
    commands,
    http::{ApiError, ApiResult, Path, Query},
    hub::{DeviceLink, Outgoing, Stored},
    journey::Transit,
    lock,
    protocol::{self, ChannelKey, DeviceId, Frame, Message},
    rules::{Level, MAX_FRAME_CHARS},
};

const MAX_PACKET_BYTES: usize = 16 * 1024 * 1024;
const MAX_WAITING_MESSAGES: usize = 64;
const MAX_PROBLEM_LENGTH: usize = 500;
const PING_CHECK: Duration = Duration::from_millis(200);

#[derive(Deserialize)]
pub struct IngestQuery {
    #[serde(default)]
    live_from: i64,
    #[serde(default, deserialize_with = "protocol::text::<0, 64, _>")]
    session: String,
}

pub async fn ingest(
    State(app): State<Shared>,
    Path(device): Path<DeviceId>,
    Query(query): Query<IngestQuery>,
    headers: HeaderMap,
    upgrade: WebSocketUpgrade,
) -> ApiResult<Response> {
    if headers.contains_key(header::ORIGIN) {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "Only devices can connect here, and not web pages"));
    }
    let key = auth::api_key(&headers).filter(|key| app.auth.get().has_key(key)).ok_or_else(|| {
        tracing::warn!("Refused device {device}, because it did not send a valid key");
        ApiError::new(StatusCode::UNAUTHORIZED, "This is not a valid API key")
    })?;
    Ok(upgrade.max_message_size(MAX_PACKET_BYTES).on_upgrade(move |socket| serve(app, socket, device, key, query)))
}

struct Membership<'a> {
    app: &'a App,
    link: &'a Arc<DeviceLink>,
}

impl<'a> Membership<'a> {
    fn new(app: &'a App, link: &'a Arc<DeviceLink>) -> Self {
        lock(&app.hub).join(link);
        Self { app, link }
    }
}

impl Drop for Membership<'_> {
    fn drop(&mut self) {
        lock(&self.app.hub).leave(self.link);
    }
}

async fn serve(app: Shared, socket: WebSocket, device: DeviceId, key: Hash, query: IngestQuery) {
    let (outbox, outgoing) = mpsc::channel(MAX_WAITING_MESSAGES);
    let link = Arc::new(DeviceLink::new(device, query.session, outbox));
    let membership = Membership::new(&app, &link);
    tracing::info!("Device {device} connected");
    lock(&app.events).add(Some(device), Level::Info, format!("{} connected", app.catalog.get().device_name(device)));

    if link.anonymous {
        lock(&app.events).add(
            Some(device),
            Level::Warning,
            format!("Device {device} sent no session identifier. Praxis can check sequence gaps only within this connection. An identical sample marked for replay may be a resend"),
        );
    }
    let (mut sink, mut stream) = socket.split();
    let mut session = Session {
        app: &app,
        link: &link,
        live_from: query.live_from,
        clock: ClockWatch::new(device),
        transit: Transit::new(),
        reported: HashSet::new(),
    };
    let mut storage_error = link.storage_error.subscribe();
    let problem = tokio::select! {
        ended = session.receive(&mut stream) => ended.err(),
        _ = storage_error.wait_for(|failed| *failed) => Some("could not read temporary telemetry"),
        () = send(&app, &mut sink, &link, outgoing) => None,
        () = app.auth.until_refused(|access| access.has_key(&key)) => Some("has a key that was replaced or removed"),
    };
    session.clock.record(&app);
    drop(membership);
    tracing::warn!("Device {device} {}", problem.unwrap_or("disconnected"));
    if let Some(problem) = problem {
        let close = CloseFrame { code: close_code::POLICY, reason: Utf8Bytes::from_static(problem) };
        let _ = time::timeout(Duration::from_secs(1), sink.send(Packet::Close(Some(close)))).await;
    }
}

async fn send(app: &App, sink: &mut SplitSink<WebSocket, Packet>, link: &DeviceLink, mut outgoing: mpsc::Receiver<Outgoing>) {
    #[derive(Serialize)]
    #[serde(rename_all = "lowercase")]
    enum Answer {
        Ack(i64),
        Error(String),
    }
    let mut stored = link.stored.subscribe();
    // The receive task may have queued the first frame before the send task started.
    stored.mark_changed();
    let mut synced = app.journal.synced();
    let mut waiting: Option<Stored> = None;
    let mut ping_check = time::interval(PING_CHECK);
    ping_check.set_missed_tick_behavior(time::MissedTickBehavior::Delay);
    loop {
        let answer = tokio::select! {
            biased;
            Some(message) = outgoing.recv() => match message {
                Outgoing::Error(problem) => serde_json::to_string(&Answer::Error(problem)),
                Outgoing::Command { json, start_by } if Instant::now() < start_by => Ok(json),
                Outgoing::Command { .. } => {
                    tracing::warn!("Did not send a command, because the device was not reading for too long");
                    continue;
                }
            },
            _ = ping_check.tick() => {
                if link.round_trip.start() && sink.send(Packet::Ping(Bytes::new())).await.is_err() {
                    return;
                }
                continue;
            }
            // Finish one confirmation before reading the next, or a steady flow of events would postpone all of them.
            Ok(()) = stored.changed(), if waiting.is_none() => {
                waiting = *stored.borrow_and_update();
                synced.mark_changed();
                continue;
            }
            // The device keeps its copy of an event frame until the disk has the event.
            Ok(()) = synced.changed(), if waiting.is_some() => {
                let position = *synced.borrow_and_update();
                let Some(frame) = waiting.take_if(|frame| frame.journal_position <= position) else { continue };
                serde_json::to_string(&Answer::Ack(frame.seq))
            }
        };
        let Ok(answer) = answer else { continue };
        if sink.send(Packet::Text(answer.into())).await.is_err() {
            return;
        }
    }
}

struct Session<'a> {
    app: &'a App,
    link: &'a Arc<DeviceLink>,
    live_from: i64,
    clock: ClockWatch,
    transit: Transit,
    reported: HashSet<ChannelKey>,
}

impl Session<'_> {
    async fn receive(&mut self, stream: &mut SplitStream<WebSocket>) -> Result<(), &'static str> {
        loop {
            let next = async {
                loop {
                    match stream.next().await {
                        Some(Ok(Packet::Text(text))) => return Ok(Some(text)),
                        Some(Ok(Packet::Binary(_))) => return Err("sent a binary message instead of text"),
                        Some(Ok(Packet::Pong(_))) => {
                            if let Some(round_trip) = self.link.round_trip.finish() {
                                self.transit.add_round_trip(round_trip);
                            }
                        }
                        Some(Ok(Packet::Ping(_))) => {}
                        Some(Ok(Packet::Close(_)) | Err(_)) | None => return Ok(None),
                    }
                }
            };
            let Some(text) = time::timeout(SILENCE, next).await.map_err(|_| "went silent")?? else { return Ok(()) };
            self.link.count_message();
            self.handle(&text)?;
        }
    }

    fn handle(&mut self, text: &str) -> Result<(), &'static str> {
        let received_at = Utc::now().timestamp_nanos_opt().unwrap_or(i64::MAX);
        let device = self.link.device;
        if text.len() > MAX_FRAME_CHARS && text.chars().count() > MAX_FRAME_CHARS {
            tracing::error!("Device {device} sent a frame of {} bytes, which is too big", text.len());
            self.answer(format!("A frame can have at most {MAX_FRAME_CHARS} characters"));
            return Ok(());
        }
        match Message::parse(text) {
            Ok(Message::Frame(frame)) => return self.handle_frame(frame, received_at),
            Ok(Message::Commands(commands)) => {
                lock(&self.app.hub).accept_commands(self.link, commands.clone());
                self.app.recorder.add_commands(self.link, commands).map_err(|error| self.storage_error(error))?;
            }
            Ok(Message::Result(result)) => commands::receive_result(self.app, self.link, result),
            Err(problem) => {
                let problem: String = problem.chars().take(MAX_PROBLEM_LENGTH).collect();
                tracing::error!("Device {device} sent an invalid frame: {problem}");
                self.answer(problem);
            }
        }
        Ok(())
    }

    fn handle_frame(&mut self, mut frame: Frame, received_at: i64) -> Result<(), &'static str> {
        let device = self.link.device;
        let is_live = frame.seq >= self.live_from;
        frame.replay = !is_live;
        let incoming = frame.samples();
        let journey = self.transit.add(frame.end(), frame.sent, received_at);
        let refusal = lock(&self.app.hub).accept(self.link, &mut frame, journey, is_live, &mut self.reported);
        frame.refused = incoming - frame.samples();
        let catalog = self.app.catalog.get();
        if let Some(refusal) = refusal {
            tracing::error!("Device {device} sent values that are not stored: {refusal}");
            let start: String = refusal.chars().take(MAX_PROBLEM_LENGTH).collect();
            lock(&self.app.events).add(
                Some(device),
                Level::Warning,
                format!("{} sent values that are not stored: {start}", catalog.device_name(device)),
            );
            self.answer(start);
        }
        frame.journal_position = lock(&self.app.events).receive(self.link, &frame, is_live, &catalog);
        self.clock.check_bounds(self.app, frame.start(), frame.end(), received_at);
        if is_live {
            self.clock.add(self.app, frame.end(), received_at);
        }
        self.app.recorder.add(self.link, frame).map_err(|error| self.storage_error(error))
    }

    fn storage_error(&self, error: std::io::Error) -> &'static str {
        let device = self.link.device;
        tracing::error!("Could not buffer data from device {device}: {error}");
        lock(&self.app.events).add(Some(device), Level::Critical, format!("Praxis could not buffer data from device {device} on disk"));
        "could not buffer telemetry on disk"
    }

    fn answer(&self, problem: String) {
        let _ = self.link.outbox.try_send(Outgoing::Error(problem));
    }
}
