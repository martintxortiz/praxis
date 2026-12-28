//! Sends commands to devices, and records how each one ended.

use std::{
    sync::Arc,
    time::{Duration, Instant},
};

use axum::{Extension, Json as JsonBody, extract::State};
use chrono::{DateTime, Utc};
use futures_util::future::join_all;
use serde::{Deserialize, Serialize};
use serde_json::{Value as Json, json};
use tokio::time;
use uuid::Uuid;

use crate::{
    App, Shared,
    auth::Login,
    catalog::{Command, Device},
    http::{ApiError, ApiResult, Json as JsonInput, Path, Query},
    hub::{DeviceLink, Outgoing},
    journal::Record,
    lock,
    protocol::{self, ChannelKey, CommandResult},
    rules::{DataType, MAX_TEXT_LENGTH},
};

/// A command that cannot start this soon is refused, because nobody expects it to still happen after that.
const START_WITHIN: Duration = Duration::from_secs(3);
/// Longer, so that a device can still answer that a command came too late.
const TIMEOUT: Duration = Duration::from_secs(5);
/// How much of the error of a device is kept, in characters.
const MAX_ERROR_LENGTH: usize = 1024;
/// The problem of a device that disconnected before it answered.
const LOST: &str = "the connection was lost before it answered";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Outcome {
    /// The handler returned. What the hardware did is only visible in telemetry.
    Succeeded,
    /// A handler failed, or a device did not get the command.
    Failed,
    /// Sent, but there was no answer. It may or may not have been executed, or still be running.
    Unknown,
}

impl Outcome {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Succeeded => "succeeded",
            Self::Failed => "failed",
            Self::Unknown => "unknown",
        }
    }
}

/// Returns how a command ended on a device, and what went wrong.
fn read_result(result: CommandResult) -> (Outcome, Option<String>) {
    if result.ok {
        return (Outcome::Succeeded, None);
    }
    // PostgreSQL cannot store a NUL character.
    let error = result.error.map(|error| error.chars().filter(|character| *character != '\0').take(MAX_ERROR_LENGTH).collect());
    (Outcome::Failed, error)
}

/// Whether a command of this type can take the value.
fn accepts(data_type: DataType, value: &Json) -> bool {
    match data_type {
        DataType::Bool => value.is_boolean(),
        DataType::Int => value.is_i64() || value.is_u64(),
        DataType::Float => value.is_number(), // an int is fine too
        DataType::Str => value.as_str().is_some_and(|text| protocol::check_text(text, 0, MAX_TEXT_LENGTH).is_ok()),
    }
}

#[derive(Deserialize)]
pub struct CommandRequest {
    value: Json,
}

#[derive(Serialize)]
struct Problem {
    /// The name of the device.
    device: String,
    text: String,
}

#[derive(Serialize)]
pub struct CommandResponse {
    id: Uuid,
    outcome: Outcome,
    /// How many should have run it.
    devices: usize,
    /// How many of those answered that they did.
    confirmed: usize,
    /// What went wrong, for every device that did not confirm.
    problems: Vec<Problem>,
}

/// Sends a value to every device that registered the command, all at the same time, and waits for their answers.
///
/// An error status (4xx) means that nothing was sent. Otherwise `outcome` tells how it went, and only is `succeeded` when every
/// device confirmed. A device that is not connected does not stop the others. Commands are never sent twice.
///
/// Only looks in memory: a slow or broken database must not stop a command.
pub async fn send_command(
    State(app): State<Shared>,
    Extension(login): Extension<Login>,
    Path(key): Path<ChannelKey>,
    JsonInput(CommandRequest { value }): JsonInput<CommandRequest>,
) -> ApiResult<JsonBody<CommandResponse>> {
    let command = app.catalog.get().commands.get(&key).cloned().ok_or_else(|| ApiError::not_found(format!("There is no command {key}")))?;
    let targets = find_targets(&app, &key, &command);
    if targets.is_empty() {
        return Err(ApiError::conflict(format!("No device has registered {key}. Nothing was sent.")));
    }
    if !command.data_type.is_some_and(|data_type| accepts(data_type, &value)) {
        let expected = command.data_type.map_or("different", DataType::as_str);
        return Err(ApiError::invalid(format!("{key} takes a {expected} value. Nothing was sent.")));
    }

    let id = Uuid::new_v4();
    let sent_at = Utc::now();
    for (device, link) in &targets {
        let (outcome, error) = match link {
            Ok(_) => (Outcome::Unknown, None),
            Err(problem) => (Outcome::Failed, Some(problem.clone())),
        };
        let (device, key, value, priority, sender) = (device.id, key.clone(), value.clone(), command.priority, login.user.clone());
        app.journal.write(Record::CommandSent { id, device, key, value, priority, sender, sent_at, outcome, error });
    }
    if targets.iter().all(|(_, link)| link.is_err()) {
        let refusals: Vec<String> =
            targets.iter().filter_map(|(device, link)| Some(format!("{}: {}.", device.name, link.as_ref().err()?))).collect();
        return Err(ApiError::conflict(format!("{} Nothing was sent.", refusals.join(" "))));
    }

    let devices = targets.len();
    let results = join_all(targets.into_iter().map(async |(device, link)| match link {
        Err(problem) => (device, Outcome::Failed, Some(problem)),
        Ok(link) => {
            // `after` lets the device refuse a command that a slow network delivers too late.
            let message = json!({ "command": {
                "id": id, "name": key, "value": value, "priority": command.priority, "start_within": START_WITHIN.as_secs(),
                "after": link.last_message()
            }});
            let (outcome, error) = execute(&app, id, &link, message.to_string()).await;
            (device, outcome, error)
        }
    }))
    .await;

    let has = |outcome: Outcome| results.iter().any(|(_, other, _)| *other == outcome);
    let outcome = [Outcome::Failed, Outcome::Unknown].into_iter().find(|outcome| has(*outcome)).unwrap_or(Outcome::Succeeded);
    let problems: Vec<Problem> = results
        .into_iter()
        .filter(|(_, outcome, _)| *outcome != Outcome::Succeeded)
        .map(|(device, _, error)| Problem { device: device.name, text: error.as_deref().unwrap_or("failed").trim_end_matches('.').into() })
        .collect();
    let details: Vec<String> = problems.iter().map(|problem| format!("{}: {}", problem.device, problem.text)).collect();
    tracing::info!("Command {id} ({}) of {}: {key} = {value} {} {}", command.priority, login.user, outcome.as_str(), details.join(", "));
    Ok(JsonBody(CommandResponse { id, outcome, devices, confirmed: devices - problems.len(), problems }))
}

/// Every device that should run the command, with its connection or why it cannot get it.
fn find_targets(app: &App, key: &ChannelKey, command: &Command) -> Vec<(Device, Result<Arc<DeviceLink>, String>)> {
    let hub = lock(&app.hub);
    let find = |device: &Device| match hub.commandable(device.id, key) {
        // An archived device was taken out of service, so nobody misses it. While it is connected it still gets commands.
        None if device.is_archived => None,
        None => Some(Err("not connected".into())),
        Some((link, data_type)) if data_type == command.data_type => Some(Ok(link)),
        Some(_) => Some(Err(format!("does not have this command as {}", command.data_type.map_or("different", DataType::as_str)))),
    };
    command.devices.iter().filter_map(|device| Some((device.clone(), find(device)?))).collect()
}

/// Sends the command to one device. Returns how it ended, and what went wrong.
async fn execute(app: &App, id: Uuid, link: &DeviceLink, message: String) -> (Outcome, Option<String>) {
    let ((outcome, error), answered_at) = match ask(id, link, message).await {
        Ok(result) => (read_result(result), Some(Utc::now())),
        Err(problem) => ((Outcome::Unknown, Some(problem.into())), None),
    };
    app.journal.write(Record::CommandEnded { id, device: link.device, outcome, error: error.clone(), answered_at });
    (outcome, error)
}

/// Returns the answer of the device, or why there is none.
async fn ask(id: Uuid, link: &DeviceLink, json: String) -> Result<CommandResult, &'static str> {
    let mut result = link.expect_result(id).ok_or(LOST)?;
    let answer = time::timeout(TIMEOUT, async {
        link.outbox.send(Outgoing::Command { json, start_by: Instant::now() + START_WITHIN }).await.map_err(|_| LOST)?;
        (&mut result).await.map_err(|_| LOST)
    })
    .await;
    link.forget_result(id);
    answer.unwrap_or_else(|_| {
        // The answer may have arrived at the last moment. After closing, later ones are recorded by `receive_result`.
        result.close();
        result.try_recv().map_err(|_| "did not answer in time")
    })
}

/// Handles the answer of a device. One that comes too late for whoever sent the command is still recorded.
pub fn receive_result(app: &App, link: &DeviceLink, result: CommandResult) {
    let Some(id) = result.command() else {
        tracing::warn!("Device {} answered a command that does not exist", link.device);
        return;
    };
    if let Err(result) = link.finish(id, result) {
        tracing::warn!("Device {} answered a command that nobody waits for anymore: {id}", link.device);
        let (outcome, error) = read_result(result);
        app.journal.write(Record::CommandEnded { id, device: link.device, outcome, error, answered_at: Some(Utc::now()) });
    }
}

#[derive(Deserialize)]
pub struct CommandFilter {
    key: Option<ChannelKey>,
    start: Option<DateTime<Utc>>,
    end: Option<DateTime<Utc>>,
    limit: Option<i64>,
}

/// What one device was told to do, and how that ended.
#[derive(Serialize, sqlx::FromRow)]
pub struct CommandRecord {
    /// The same for every device that should get the command.
    id: Uuid,
    device: String,
    key: String,
    value: Json,
    priority: String,
    /// The name of the user. Empty for commands from before there was a login.
    sender: Option<String>,
    sent_at: DateTime<Utc>,
    answered_at: Option<DateTime<Utc>>,
    outcome: String,
    error: Option<String>,
}

/// Every command that was sent or could not be sent, newest first. There is one record for each device that should have run it.
pub async fn list_commands(State(app): State<Shared>, Query(filter): Query<CommandFilter>) -> ApiResult<JsonBody<Vec<CommandRecord>>> {
    let records = sqlx::query_as(
        "SELECT * FROM command_log
         WHERE ($1::text IS NULL OR key = $1) AND ($2::timestamptz IS NULL OR sent_at >= $2) AND ($3::timestamptz IS NULL OR sent_at <= $3)
         ORDER BY sent_at DESC, device LIMIT $4",
    )
    .bind(filter.key.as_ref().map(ChannelKey::as_str))
    .bind(filter.start)
    .bind(filter.end)
    .bind(crate::history::check_limit(filter.limit)?)
    .fetch_all(&app.pools.requests)
    .await?;
    Ok(JsonBody(records))
}
