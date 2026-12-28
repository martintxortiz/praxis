//! The Praxis API: receives telemetry of devices, stores it, and passes it on to browsers.
//!
//! Each connection has its own task, and so has everything in the background: `recorder`, `journal`, `storage`, `watch` and `auth`. They
//! share `App`. Its locks are only held for a moment and never while waiting for the network or the database.

mod archive;
mod auth;
mod catalog;
mod clock;
mod commands;
mod db;
mod events;
mod history;
mod http;
mod hub;
mod ingest;
mod journal;
mod live;
mod nodes;
mod protocol;
mod recorder;
mod rules;
mod storage;
mod tree;
mod watch;

use std::{
    env,
    error::Error,
    io::{IsTerminal, Read, Write},
    net::{Ipv4Addr, SocketAddr, TcpStream},
    process::ExitCode,
    sync::{Arc, Mutex, MutexGuard, PoisonError},
    time::Duration,
};

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, State},
    middleware,
    routing::{delete, get, post},
    serve::ListenerExt,
};
use chrono::{DateTime, Utc};
use serde::Serialize;
use tokio::{
    net::TcpListener,
    signal,
    sync::{Semaphore, watch as signals},
    task::JoinSet,
    time,
};

use crate::{
    auth::AuthStore, catalog::CatalogStore, db::Pools, events::EventLog, hub::Hub, journal::Journal, protocol::DeviceId,
    recorder::Recorder, storage::Storage,
};

const DEFAULT_ADDRESS: &str = "127.0.0.1:8000";
/// The web client accepts schematics of up to 8 MB.
const MAX_BODY_BYTES: usize = 10_000_000;
/// How many history requests run at once.
const HISTORY_TURNS: usize = 8;
/// Both sides of a WebSocket send something every second. After a longer silence the connection is dead, even if it still looks open.
const SILENCE: Duration = Duration::from_secs(5);
/// Docker stops the API by force after 10 seconds.
const FINISH_REQUESTS: Duration = Duration::from_secs(4);
const FINISH_JOURNAL: Duration = Duration::from_secs(5);

/// Everything the tasks share. Take only one lock at a time, so that two tasks never wait for each other.
pub struct App {
    pools: Pools,
    auth: AuthStore,
    catalog: CatalogStore,
    hub: Mutex<Hub>,
    events: Mutex<EventLog>,
    recorder: Recorder,
    journal: Journal,
    storage: Storage,
    tree_changed: signals::Sender<()>,
    history_turns: Semaphore,
}

pub type Shared = Arc<App>;

/// A task that stopped while it had the lock must not stop all others.
pub fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

#[derive(Serialize)]
struct Health {
    /// The API still answers with 200 when degraded, because live values and commands go on without the database.
    status: &'static str,
    timestamp: DateTime<Utc>,
    /// False while the database refuses telemetry, or does not answer.
    is_storing: bool,
    queued_samples: usize,
}

async fn health(State(app): State<Shared>) -> Json<Health> {
    let is_storing = app.recorder.is_storing();
    let status = if is_storing { "ok" } else { "degraded" };
    Json(Health { status, timestamp: Utc::now(), is_storing, queued_samples: app.recorder.queued_samples() })
}

/// Every address of the API.
fn router(app: Shared) -> Router {
    // For everyone. A device shows a key instead of logging in.
    let open = Router::new()
        .route("/health", get(health))
        .route("/login", post(auth::login).layer(DefaultBodyLimit::max(8 * 1024)))
        .route("/ws/ingest/{device}", get(ingest::ingest));
    // Only for the user who manages the others, and who may delete for good.
    let admin = Router::new()
        .route("/users", get(auth::list_users))
        .route("/users/{name}", post(auth::create_user).put(auth::change_password).delete(auth::remove_user))
        .route("/api-keys", get(auth::list_keys))
        .route("/api-keys/{name}", post(auth::create_key).delete(auth::remove_key))
        .route("/data", get(storage::list_sources).delete(storage::delete_everything))
        .route("/data/{source}", delete(storage::delete_source))
        .route("/archive/recorded", post(archive::count_recorded))
        .route("/archive/delete", post(archive::delete))
        .route_layer(middleware::from_fn(auth::require_admin));
    // Add new routes here, so that they need a login.
    let private = Router::new()
        .route("/logout", post(auth::logout))
        .route("/session", get(auth::session))
        .route("/nodes", get(nodes::list_nodes).post(nodes::create_node).patch(nodes::update_nodes))
        .route("/nodes/{id}", get(nodes::get_node).patch(nodes::update_node))
        .route("/archive", get(archive::list))
        .route("/devices", get(nodes::list_devices))
        .route("/devices/{id}", get(nodes::get_device))
        .route("/channels", get(history::list_channels))
        .route("/channels/{key}/history", get(history::channel_history))
        .route("/commands", get(commands::list_commands))
        .route("/commands/{key}", post(commands::send_command))
        .route("/ws/live", get(live::live))
        .merge(admin)
        .route_layer(middleware::from_fn_with_state(Arc::clone(&app), auth::require_login));
    Router::new()
        .nest("/api/v1", open.merge(private))
        .layer(DefaultBodyLimit::max(MAX_BODY_BYTES))
        .layer(middleware::from_fn(http::finish))
        .with_state(app)
}

fn address() -> Result<SocketAddr, Box<dyn Error>> {
    let address = env::var("PRAXIS_API_ADDRESS").unwrap_or_else(|_| DEFAULT_ADDRESS.into());
    Ok(address.parse().map_err(|error| format!("PRAXIS_API_ADDRESS is {address:?}: {error}"))?)
}

/// Starts everything, and returns once the API has stopped.
async fn run() -> Result<(), Box<dyn Error>> {
    let listener = TcpListener::bind(address()?).await?;
    let pools = db::connect().await?;
    db::migrate(&pools.background).await?;
    auth::create_first_user(&pools.background).await?;

    let (journal, records) = Journal::new();
    let (recorder, queue) = Recorder::new();
    let auth = AuthStore::load(pools.background.clone()).await?;
    let catalog = CatalogStore::load(pools.background.clone()).await?;
    let events = EventLog::load(journal.clone(), &pools.background, &catalog.get()).await?;
    let mut hub = Hub::default();
    // Devices that send no session only have a clock. Those with an alert are checked again, or it would never end.
    let known: Vec<String> = sqlx::query_scalar(
        "SELECT device FROM device_session UNION SELECT device FROM clock_offset
         UNION SELECT split_part(key, ':', 2) FROM event WHERE key LIKE 'connection:%' AND ended_at IS NULL",
    )
    .fetch_all(&pools.background)
    .await?;
    for device in known.iter().filter_map(|id| DeviceId::parse(id)) {
        hub.expect_device(device);
    }
    let app = Arc::new(App {
        pools,
        auth,
        catalog,
        hub: Mutex::new(hub),
        events: Mutex::new(events),
        recorder,
        journal,
        storage: Storage::default(),
        tree_changed: signals::Sender::new(()),
        history_turns: Semaphore::new(HISTORY_TURNS),
    });

    let mut background = JoinSet::new();
    background.spawn(recorder::run(Arc::clone(&app), queue));
    background.spawn(journal::run(app.pools.background.clone(), records));
    background.spawn(storage::run(Arc::clone(&app)));
    background.spawn(watch::run(Arc::clone(&app)));
    background.spawn(auth::run(Arc::clone(&app)));

    tracing::info!("Listening on http://{}", listener.local_addr()?);
    let (stop, mut stopping) = signals::channel(false);
    // Small messages are sent immediately, and not collected first.
    let listener = listener.tap_io(|connection| {
        if let Err(error) = connection.set_nodelay(true) {
            tracing::warn!("A connection may be slow: {error}");
        }
    });
    let server = axum::serve(listener, router(Arc::clone(&app))).with_graceful_shutdown(async move {
        let _ = stopping.wait_for(|is_stopping| *is_stopping).await;
    });
    let mut server = std::pin::pin!(server.into_future());
    let ended: Result<(), Box<dyn Error>> = tokio::select! {
        ended = &mut server => ended.map_err(Into::into),
        () = stop_signal() => {
            tracing::info!("Stopping");
            stop.send_replace(true);
            // Frames that are still queued were not confirmed, so their devices send them again.
            if time::timeout(FINISH_REQUESTS, server).await.is_err() {
                tracing::warn!("Some requests did not finish");
            }
            Ok(())
        }
        // None of them ever ends by itself. Without one, telemetry could be lost unseen, so Docker has to start the API again.
        ended = background.join_next() => Err(format!("A background task stopped: {ended:?}").into()),
    };
    app.journal.finish(FINISH_JOURNAL).await;
    ended
}

/// Ctrl+C, or `docker stop`.
async fn stop_signal() {
    #[cfg(unix)]
    let terminated = async {
        match signal::unix::signal(signal::unix::SignalKind::terminate()) {
            Ok(mut signal) => {
                signal.recv().await;
            }
            Err(error) => {
                tracing::error!("Cannot listen for SIGTERM: {error}");
                std::future::pending::<()>().await;
            }
        }
    };
    #[cfg(not(unix))]
    let terminated = std::future::pending::<()>();
    tokio::select! {
        _ = signal::ctrl_c() => {}
        () = terminated => {}
    }
}

/// For the health check of Docker, because the image has no other programs.
fn is_healthy() -> Result<bool, Box<dyn Error>> {
    let limit = Duration::from_secs(3);
    let mut connection = TcpStream::connect_timeout(&(Ipv4Addr::LOCALHOST, address()?.port()).into(), limit)?;
    connection.set_read_timeout(Some(limit))?;
    connection.write_all(b"GET /api/v1/health HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n")?;
    let mut answer = String::new();
    connection.read_to_string(&mut answer)?;
    Ok(answer.starts_with("HTTP/1.1 200"))
}

#[tokio::main]
async fn main() -> ExitCode {
    let _ = dotenvy::dotenv(); // the file is optional
    let arguments: Vec<String> = env::args().skip(1).collect();
    if arguments == ["health"] {
        return if is_healthy().unwrap_or(false) { ExitCode::SUCCESS } else { ExitCode::FAILURE };
    }
    tracing_subscriber::fmt().with_ansi(std::io::stdout().is_terminal()).init(); // no color codes in the log of Docker
    let ended = if arguments.is_empty() { run().await } else { auth::manage(&arguments).await };
    match ended {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            tracing::error!("{error}");
            ExitCode::FAILURE
        }
    }
}
