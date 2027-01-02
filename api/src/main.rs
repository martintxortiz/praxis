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
mod journey;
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
    Router,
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
    auth::AuthStore,
    catalog::CatalogStore,
    db::Pools,
    events::EventLog,
    http::Json,
    hub::Hub,
    journal::Journal,
    protocol::{ChannelKey, DeviceId, Value},
    recorder::Recorder,
    rules::DataType,
    storage::Storage,
};

const DEFAULT_ADDRESS: &str = "127.0.0.1:8000";
const MAX_BODY_BYTES: usize = 10_000_000;
const HISTORY_TURNS: usize = 8;
const SILENCE: Duration = Duration::from_secs(5);
const FINISH_REQUESTS: Duration = Duration::from_secs(4);
const FINISH_JOURNAL: Duration = Duration::from_secs(5);

pub struct App {
    pools: Pools,
    auth: AuthStore,
    catalog: CatalogStore,
    hub: Mutex<Hub>,
    events: Mutex<EventLog>,
    recorder: Recorder,
    journal: Arc<Journal>,
    storage: Storage,
    tree_changed: signals::Sender<()>,
    history_turns: Semaphore,
}

pub type Shared = Arc<App>;

pub fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

#[derive(Serialize)]
struct Health {
    status: &'static str,
    timestamp: DateTime<Utc>,
    is_storing: bool,
    is_journaling: bool,
    queued_samples: usize,
}

async fn health(State(app): State<Shared>) -> Json<Health> {
    let is_storing = app.recorder.is_storing();
    let is_journaling = app.journal.is_healthy();
    let status = if is_storing && is_journaling { "ok" } else { "degraded" };
    Json(Health { status, timestamp: Utc::now(), is_storing, is_journaling, queued_samples: app.recorder.queued_samples() })
}

fn router(app: Shared) -> Router {
    let open = Router::new()
        .route("/health", get(health))
        .route("/login", post(auth::login).layer(DefaultBodyLimit::max(8 * 1024)))
        .route("/ws/ingest/{device}", get(ingest::ingest));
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
    let private = Router::new()
        .route("/logout", post(auth::logout))
        .route("/session", get(auth::session))
        .route("/nodes", get(nodes::list_nodes).post(nodes::create_node).patch(nodes::update_nodes))
        .route("/nodes/{id}", get(nodes::get_node).patch(nodes::update_node))
        .route("/archive", get(archive::list))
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

async fn run() -> Result<(), Box<dyn Error>> {
    let listener = TcpListener::bind(address()?).await?;
    let pools = db::connect().await?;
    db::migrate(&pools.background).await?;
    auth::create_first_user(&pools.background).await?;

    let journal = Journal::open()?;
    journal.drain(&pools.background).await?;
    let recorder = Recorder::default();
    let auth = AuthStore::load(pools.background.clone()).await?;
    let catalog = CatalogStore::load(pools.background.clone()).await?;
    let events = EventLog::load(journal.clone(), &pools.background, &catalog.get()).await?;
    let mut hub = Hub::default();
    let known: Vec<String> = sqlx::query_scalar(
        "SELECT device FROM device_session UNION SELECT device FROM clock_offset
         UNION SELECT split_part(key, ':', 2) FROM event WHERE key LIKE 'connection:%' AND ended_at IS NULL",
    )
    .fetch_all(&pools.background)
    .await?;
    for device in known.iter().filter_map(|id| DeviceId::parse(id)) {
        hub.expect_device(device);
    }
    let types = &catalog.get().channel_types;
    for channel in history::latest_samples(&pools.background).await? {
        if let (Some(key), Some(device), Some(time)) =
            (ChannelKey::parse(&channel.key), DeviceId::parse(&channel.device), channel.last.time.timestamp_nanos_opt())
        {
            let value = match (types.get(&key), channel.last.value) {
                (Some(DataType::Bool), Value::Number(number)) => Value::Bool(number != 0.0),
                (_, value) => value,
            };
            hub.seed(key, device, time, value);
        }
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
    background.spawn(recorder::run(Arc::clone(&app)));
    background.spawn(Arc::clone(&app.journal).sync());
    background.spawn(Arc::clone(&app.journal).run(app.pools.background.clone()));
    background.spawn(storage::run(Arc::clone(&app)));
    background.spawn(watch::run(Arc::clone(&app)));
    background.spawn(auth::run(Arc::clone(&app)));

    tracing::info!("Listening on http://{}", listener.local_addr()?);
    let (stop, mut stopping) = signals::channel(false);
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
            if time::timeout(FINISH_REQUESTS, server).await.is_err() {
                tracing::warn!("Some requests did not finish");
            }
            Ok(())
        }
        ended = background.join_next() => Err(format!("A background task stopped: {ended:?}").into()),
    };
    app.journal.finish(FINISH_JOURNAL).await;
    ended
}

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

fn is_healthy(liveness_only: bool) -> Result<bool, Box<dyn Error>> {
    #[derive(serde::Deserialize)]
    struct Report {
        status: String,
    }

    let limit = Duration::from_secs(3);
    let mut connection = TcpStream::connect_timeout(&(Ipv4Addr::LOCALHOST, address()?.port()).into(), limit)?;
    connection.set_read_timeout(Some(limit))?;
    connection.write_all(b"GET /api/v1/health HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n")?;
    let mut answer = String::new();
    connection.read_to_string(&mut answer)?;
    let Some((headers, body)) = answer.split_once("\r\n\r\n") else { return Ok(false) };
    let report = serde_json::from_str::<Report>(body)?;
    println!("{body}");
    Ok(headers.starts_with("HTTP/1.1 200 ") && (liveness_only || report.status == "ok"))
}

#[tokio::main]
async fn main() -> ExitCode {
    let _ = dotenvy::dotenv();
    let arguments: Vec<String> = env::args().skip(1).collect();
    if arguments == ["health"] || arguments == ["live"] {
        return if is_healthy(arguments == ["live"]).unwrap_or(false) { ExitCode::SUCCESS } else { ExitCode::FAILURE };
    }
    tracing_subscriber::fmt().with_ansi(std::io::stdout().is_terminal()).init();
    let ended = if arguments.is_empty() { run().await } else { auth::manage(&arguments).await };
    match ended {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            tracing::error!("{error}");
            ExitCode::FAILURE
        }
    }
}
