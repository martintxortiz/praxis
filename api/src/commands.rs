use std::{
    sync::Arc,
    time::{Duration, Instant},
};

use axum::{Extension, extract::State, http::StatusCode};
use chrono::{DateTime, Utc};
use futures_util::future::join_all;
use serde::{Deserialize, Serialize};
use serde_json::{Value as JsonValue, json};
use tokio::time;
use uuid::Uuid;

use crate::{
    App, Shared,
    auth::Login,
    catalog::Command,
    http::{ApiError, ApiResult, Json, Path, Query},
    hub::{DeviceLink, Outgoing},
    journal::Record,
    lock,
    protocol::{self, ChannelKey, CommandResult, DeviceId},
    rules::{DataType, MAX_TEXT_LENGTH, Outcome},
};

const START_WITHIN: Duration = Duration::from_secs(3);
const TIMEOUT: Duration = Duration::from_secs(5);
const MAX_ERROR_LENGTH: usize = 1024;
const LOST: &str = "the connection was lost before it answered";

fn read_result(result: CommandResult) -> (Outcome, Option<String>) {
    if result.ok {
        return (Outcome::Succeeded, None);
    }
    let error = result.error.map(|error| error.chars().filter(|character| *character != '\0').take(MAX_ERROR_LENGTH).collect());
    (Outcome::Failed, error)
}

fn accepts(data_type: DataType, value: &JsonValue) -> bool {
    match data_type {
        DataType::Bool => value.is_boolean(),
        DataType::Int => value.as_i64().is_some_and(|number| number.unsigned_abs() < (1_u64 << 53)),
        DataType::Float => value.is_number(),
        DataType::Str => value.as_str().is_some_and(|text| protocol::check_text(text, 0, MAX_TEXT_LENGTH).is_ok()),
    }
}

#[derive(Deserialize)]
pub struct CommandRequest {
    value: JsonValue,
    devices: Option<Vec<DeviceId>>,
    workspace_id: Option<Uuid>,
}

#[derive(Serialize)]
struct Problem {
    device: String,
    text: String,
}

#[derive(Serialize)]
pub struct CommandResponse {
    id: Uuid,
    outcome: Outcome,
    devices: usize,
    confirmed: usize,
    problems: Vec<Problem>,
}

pub async fn send_command(
    State(app): State<Shared>,
    Extension(login): Extension<Login>,
    Path(key): Path<ChannelKey>,
    Json(CommandRequest { value, devices, workspace_id }): Json<CommandRequest>,
) -> ApiResult<Json<CommandResponse>> {
    let catalog = app.catalog.get();
    if workspace_id.is_some_and(|id| !catalog.workspaces.contains(&id)) {
        return Err(ApiError::conflict("This workspace is no longer available. Nothing was sent."));
    }
    if catalog.duplicate_commands.contains(&key) {
        return Err(ApiError::conflict(format!("{key} has two definitions. Archive one in Channels. Nothing was sent.")));
    }
    let command = catalog.commands.get(&key).ok_or_else(|| ApiError::not_found(format!("There is no command {key}")))?;
    if command.devices.is_empty() {
        return Err(ApiError::conflict(format!("No active device has registered {key}. Nothing was sent.")));
    }
    let targets = find_targets(&app, &key, command, devices)?;
    if !command.data_type.is_some_and(|data_type| accepts(data_type, &value)) {
        let expected = command.data_type.map_or("different", DataType::as_str);
        return Err(ApiError::invalid(format!("{key} takes a {expected} value. Nothing was sent.")));
    }

    let id = Uuid::new_v4();
    let sent_at = Utc::now();
    let mut records = Vec::with_capacity(targets.len());
    for &(device, ref link) in &targets {
        let (outcome, error) = match link {
            Ok(_) => (Outcome::Unknown, None),
            Err(problem) => (Outcome::Failed, Some(problem.clone())),
        };
        let (key, value, priority, sender) = (key.clone(), value.clone(), command.priority, login.user.clone());
        records.push(Record::CommandSent { id, device: device.to_string(), key, value, priority, sender, sent_at, outcome, error });
    }
    // A broadcast has one durability boundary. Do not send to any target before the sync succeeds.
    let refusal = || ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "Could not record the command. Nothing was sent.");
    if app.journal.has_loss() || !app.journal.write_batch(&records) {
        return Err(refusal());
    }
    if !app.journal.wait_synced().await {
        for &(device, _) in targets.iter().filter(|(_, link)| link.is_ok()) {
            let error = Some("Praxis could not save the command on disk. Nothing was sent".into());
            app.journal.write(Record::CommandEnded { id, device: device.to_string(), outcome: Outcome::Failed, error, answered_at: None });
        }
        return Err(refusal());
    }
    if targets.iter().all(|(_, link)| link.is_err()) {
        let refusals: Vec<String> = targets
            .iter()
            .filter_map(|&(device, ref link)| Some(format!("{}: {}.", catalog.device_name(device), link.as_ref().err()?)))
            .collect();
        return Err(ApiError::conflict(format!("{} Nothing was sent.", refusals.join(" "))));
    }

    let devices = targets.len();
    let results = join_all(targets.into_iter().map(async |(device, link)| match link {
        Err(problem) => (device, Outcome::Failed, Some(problem)),
        Ok(link) => {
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
        .map(|(device, _, error)| Problem {
            device: catalog.device_name(device),
            text: error.as_deref().unwrap_or("failed").trim_end_matches('.').into(),
        })
        .collect();
    let details: Vec<String> = problems.iter().map(|problem| format!("{}: {}", problem.device, problem.text)).collect();
    tracing::info!("Command {id} ({}) of {}: {key} = {value} {outcome} {}", command.priority, login.user, details.join(", "));
    Ok(Json(CommandResponse { id, outcome, devices, confirmed: devices - problems.len(), problems }))
}

type Target = (DeviceId, Result<Arc<DeviceLink>, String>);

fn find_targets(app: &App, key: &ChannelKey, command: &Command, devices: Option<Vec<DeviceId>>) -> ApiResult<Vec<Target>> {
    // Validate the entire selection before queueing anything. Never expand a stale selection to new devices.
    let selected: Vec<DeviceId> = match devices {
        Some(ids) => {
            let selected: Vec<DeviceId> = command.devices.iter().copied().filter(|id| ids.contains(id)).collect();
            if selected.is_empty() || selected.len() != ids.len() {
                return Err(ApiError::conflict("Check the selected devices and try again. Nothing was sent."));
            }
            selected
        }
        None => match command.devices.as_slice() {
            &[only] => vec![only],
            _ => return Err(ApiError::conflict("Choose which devices should receive this command. Nothing was sent.")),
        },
    };
    let hub = lock(&app.hub);
    let find = |device: DeviceId| match hub.commandable(device, key) {
        None => Err("not connected".into()),
        Some((link, data_type)) if data_type == command.data_type => Ok(link),
        Some(_) => Err(format!("does not have this command as {}", command.data_type.map_or("different", DataType::as_str))),
    };
    Ok(selected.into_iter().map(|device| (device, find(device))).collect())
}

async fn execute(app: &App, id: Uuid, link: &DeviceLink, message: String) -> (Outcome, Option<String>) {
    let ((outcome, error), answered_at) = match ask(id, link, message).await {
        Ok(result) => (read_result(result), Some(Utc::now())),
        Err(problem) => ((Outcome::Unknown, Some(problem.into())), None),
    };
    if !app.journal.write(Record::CommandEnded { id, device: link.device.to_string(), outcome, error: error.clone(), answered_at }) {
        return (Outcome::Unknown, Some("The command may have run. Praxis could not save its result on disk".into()));
    }
    (outcome, error)
}

async fn ask(id: Uuid, link: &DeviceLink, json: String) -> Result<CommandResult, &'static str> {
    // Dropping the HTTP request also drops this future, even while the device is still connected.
    struct Pending<'a>(&'a DeviceLink, Uuid);
    impl Drop for Pending<'_> {
        fn drop(&mut self) {
            self.0.forget_result(self.1);
        }
    }
    let mut result = link.expect_result(id).ok_or(LOST)?;
    let _pending = Pending(link, id);
    let answer = time::timeout(TIMEOUT, async {
        link.outbox.send(Outgoing::Command { json, start_by: Instant::now() + START_WITHIN }).await.map_err(|_| LOST)?;
        (&mut result).await.map_err(|_| LOST)
    })
    .await;
    answer.unwrap_or_else(|_| {
        result.close();
        result.try_recv().map_err(|_| "did not answer in time")
    })
}

pub fn receive_result(app: &App, link: &DeviceLink, result: CommandResult) {
    let Some(id) = result.command() else {
        tracing::warn!("Device {} answered a command that does not exist", link.device);
        return;
    };
    if let Err(result) = link.finish(id, result) {
        tracing::warn!("Device {} answered a command that nobody waits for anymore: {id}", link.device);
        let (outcome, error) = read_result(result);
        app.journal.write(Record::CommandEnded { id, device: link.device.to_string(), outcome, error, answered_at: Some(Utc::now()) });
    }
}

#[derive(Deserialize)]
pub struct CommandFilter {
    key: Option<ChannelKey>,
    start: Option<DateTime<Utc>>,
    end: Option<DateTime<Utc>>,
    limit: Option<i64>,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct CommandRecord {
    id: Uuid,
    device: String,
    key: String,
    value: JsonValue,
    priority: String,
    sender: Option<String>,
    sent_at: DateTime<Utc>,
    answered_at: Option<DateTime<Utc>>,
    outcome: String,
    error: Option<String>,
}

pub async fn list_commands(State(app): State<Shared>, Query(filter): Query<CommandFilter>) -> ApiResult<Json<Vec<CommandRecord>>> {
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
    Ok(Json(records))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn cancelling_a_request_releases_its_pending_result() {
        let (sender, mut receiver) = tokio::sync::mpsc::channel(1);
        let link = DeviceLink::new(DeviceId::parse("1000000001").unwrap(), "run".into(), sender);
        let mut request = Box::pin(ask(Uuid::new_v4(), &link, String::new()));
        tokio::select! {
            _ = &mut request => panic!("the device has not answered"),
            Some(_) = receiver.recv() => {}
        }
        assert_eq!(link.pending_count(), 1);
        drop(request);
        assert_eq!(link.pending_count(), 0);
    }
}
