use std::{
    collections::HashSet,
    sync::Arc,
    time::{Duration, Instant},
};

use axum::{
    extract::{
        State,
        ws::{CloseFrame, Message as Packet, Utf8Bytes, WebSocket, WebSocketUpgrade, close_code},
    },
    http::{HeaderMap, StatusCode, header},
    response::Response,
};
use futures_util::{
    SinkExt, StreamExt,
    stream::{SplitSink, SplitStream},
};
use serde::{Deserialize, Serialize};
use tokio::{
    sync::{mpsc, watch},
    time,
};

use crate::{
    App, SILENCE, Shared,
    auth::{self, Hash},
    clock::ClockWatch,
    commands,
    http::{ApiError, ApiResult, Path, Query},
    hub::{DeviceLink, Outgoing},
    lock,
    protocol::{self, ChannelKey, DeviceId, Frame, Message},
    rules::{Level, MAX_FRAME_CHARS},
};

const MAX_PACKET_BYTES: usize = 16 * 1024 * 1024;
const MAX_WAITING_MESSAGES: usize = 64;
const MAX_PROBLEM_LENGTH: usize = 500;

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

    let (mut sink, mut stream) = socket.split();
    let mut session = Session {
        app: &app,
        link: &link,
        live_from: query.live_from,
        clock: ClockWatch::new(device),
        reported: HashSet::new(),
        skips_storing: false,
    };
    let problem = tokio::select! {
        ended = session.receive(&mut stream) => ended.err(),
        () = send(&mut sink, link.stored.subscribe(), outgoing) => None,
        () = app.auth.until_refused(|access| access.has_key(&key)) => Some("has a key that was replaced or removed"),
    };
    session.clock.stop(&app);
    drop(membership);
    tracing::warn!("Device {device} {}", problem.unwrap_or("disconnected"));
    if let Some(problem) = problem {
        let close = CloseFrame { code: close_code::POLICY, reason: Utf8Bytes::from_static(problem) };
        let _ = time::timeout(Duration::from_secs(1), sink.send(Packet::Close(Some(close)))).await;
    }
}

async fn send(sink: &mut SplitSink<WebSocket, Packet>, mut stored: watch::Receiver<Option<i64>>, mut outgoing: mpsc::Receiver<Outgoing>) {
    #[derive(Serialize)]
    #[serde(rename_all = "lowercase")]
    enum Answer {
        Ack(i64),
        Error(String),
    }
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
            Ok(()) = stored.changed() => match *stored.borrow_and_update() {
                Some(seq) => serde_json::to_string(&Answer::Ack(seq)),
                None => continue,
            },
            else => return,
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
    reported: HashSet<ChannelKey>,
    skips_storing: bool,
}

impl Session<'_> {
    async fn receive(&mut self, stream: &mut SplitStream<WebSocket>) -> Result<(), &'static str> {
        loop {
            let next = async {
                loop {
                    match stream.next().await {
                        Some(Ok(Packet::Text(text))) => return Ok(Some(text)),
                        Some(Ok(Packet::Binary(_))) => return Err("sent a binary message instead of text"),
                        Some(Ok(Packet::Ping(_) | Packet::Pong(_))) => {}
                        Some(Ok(Packet::Close(_)) | Err(_)) | None => return Ok(None),
                    }
                }
            };
            let Some(text) = time::timeout(SILENCE, next).await.map_err(|_| "went silent")?? else { return Ok(()) };
            self.link.count_message();
            time::timeout(SILENCE, self.handle(&text)).await.map_err(|_| "had to wait too long for the database")??;
        }
    }

    async fn handle(&mut self, text: &str) -> Result<(), &'static str> {
        let device = self.link.device;
        if text.len() > MAX_FRAME_CHARS && text.chars().count() > MAX_FRAME_CHARS {
            tracing::error!("Device {device} sent a frame of {} bytes, which is too big", text.len());
            self.answer(format!("A frame can have at most {MAX_FRAME_CHARS} characters"));
            return Ok(());
        }
        match Message::parse(text) {
            Ok(Message::Frame(frame)) => return self.handle_frame(frame).await,
            Ok(Message::Commands(commands)) => {
                lock(&self.app.hub).accept_commands(self.link, commands.clone());
                self.skips_storing |= !self.app.recorder.try_add_commands(self.link, commands);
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

    async fn handle_frame(&mut self, mut frame: Frame) -> Result<(), &'static str> {
        let device = self.link.device;
        let is_live = frame.seq >= self.live_from;
        let refusal = lock(&self.app.hub).accept(self.link, &mut frame, is_live, &mut self.reported);
        let catalog = self.app.catalog.get();
        if let Some(refusal) = refusal {
            tracing::error!("Device {device} sent values that are not stored: {refusal}");
            let start: String = refusal.chars().take(MAX_PROBLEM_LENGTH).collect();
            lock(&self.app.events).add(
                Some(device),
                Level::Warning,
                format!("{} sent values that are not stored: {start}", catalog.device_name(device)),
            );
            self.answer(refusal);
        }
        lock(&self.app.events).receive(self.link, &frame, is_live, &catalog);
        if !is_live {
            self.app.recorder.add(self.link, frame).await;
            return Ok(());
        }
        self.clock.add(self.app, frame.end());
        self.skips_storing = self.skips_storing || !self.app.recorder.try_add(self.link, frame);
        if self.skips_storing && self.app.recorder.has_caught_up() {
            return Err("has to resend what could not be stored");
        }
        Ok(())
    }

    fn answer(&self, problem: String) {
        let _ = self.link.outbox.try_send(Outgoing::Error(problem));
    }
}
