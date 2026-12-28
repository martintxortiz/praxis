use std::collections::HashSet;

use axum::{Extension, Json as JsonBody, extract::State, http::StatusCode};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    App, Shared,
    auth::Login,
    http::{ApiError, ApiResult, Json as JsonInput},
    lock, nodes,
    rules::NodeType,
    storage,
};

#[derive(Serialize, sqlx::FromRow)]
struct Hidden {
    id: Uuid,
    parent_id: Uuid,
    tree: String,
    folders: Vec<String>,
    #[serde(rename = "type")]
    #[sqlx(rename = "type", try_from = "String")]
    node_type: NodeType,
    name: String,
    key: Option<String>,
    archived: bool,
    updated_at: DateTime<Utc>,
    updated_by: Option<String>,
}

#[derive(Serialize)]
pub struct Archived {
    #[serde(flatten)]
    node: Hidden,
    used_by: Option<String>,
}

async fn find_hidden(executor: impl sqlx::PgExecutor<'_>, ids: Option<&[Uuid]>) -> sqlx::Result<Vec<Hidden>> {
    sqlx::query_as(
        "WITH RECURSIVE place AS (
             SELECT id, name AS tree, ARRAY[]::text[] AS path, false AS is_hidden FROM node WHERE type = 'ROOT'
             UNION ALL
             SELECT node.id, place.tree, place.path || node.name::text, place.is_hidden OR node.archived
             FROM node JOIN place ON node.parent_id = place.id
         )
         SELECT id, parent_id, tree, trim_array(path, 1) AS folders, type, name, content->>'key' AS key, archived, updated_at, updated_by
         FROM node JOIN place USING (id) WHERE is_hidden AND ($1::uuid[] IS NULL OR id = ANY($1)) ORDER BY updated_at DESC, name",
    )
    .bind(ids)
    .fetch_all(executor)
    .await
}

fn find_users(app: &App, nodes: Vec<Hidden>) -> Vec<Archived> {
    let catalog = app.catalog.get();
    let hub = lock(&app.hub);
    let add_user = |node: Hidden| {
        let user = node.key.as_deref().and_then(|key| hub.user_of(node.node_type, key));
        Archived { used_by: user.map(|device| catalog.device_name(device)), node }
    };
    nodes.into_iter().map(add_user).collect()
}

pub async fn list(State(app): State<Shared>) -> ApiResult<JsonBody<Vec<Archived>>> {
    Ok(JsonBody(find_users(&app, find_hidden(&app.pools.requests, None).await?)))
}

fn sources(nodes: &[Hidden]) -> (Vec<String>, Vec<String>) {
    let with_key = nodes.iter().filter_map(|node| Some((node.node_type, node.key.clone()?)));
    let (devices, channels): (Vec<_>, Vec<_>) = with_key.partition(|(node_type, _)| *node_type == NodeType::Device);
    let keys = |nodes: Vec<(NodeType, String)>| nodes.into_iter().map(|(_, key)| key).collect();
    (keys(devices), keys(channels))
}

async fn remove_shared(connection: &mut sqlx::PgConnection, deleted: &[Uuid], channels: &mut Vec<String>) -> sqlx::Result<()> {
    let shared: HashSet<String> = sqlx::query_scalar(
        "SELECT content->>'key' FROM node WHERE type IN ('DATA', 'COMMAND', 'VIRTUAL') AND content->>'key' = ANY($1) AND id <> ALL($2)",
    )
    .bind(&*channels)
    .bind(deleted)
    .fetch_all(connection)
    .await?
    .into_iter()
    .collect();
    channels.retain(|key| !shared.contains(key));
    Ok(())
}

#[derive(Deserialize)]
pub struct Selection {
    ids: Vec<Uuid>,
}

#[derive(Serialize)]
pub struct Recorded {
    samples: i64,
}

pub async fn count_recorded(
    State(app): State<Shared>,
    JsonInput(Selection { ids }): JsonInput<Selection>,
) -> ApiResult<JsonBody<Recorded>> {
    let mut connection = app.pools.requests.acquire().await?;
    let (devices, mut channels) = sources(&find_hidden(&mut *connection, Some(&ids)).await?);
    remove_shared(&mut connection, &ids, &mut channels).await?;
    let samples = sqlx::query_scalar("SELECT count(*) FROM sample WHERE device = ANY($1) OR channel = ANY($2)")
        .bind(devices)
        .bind(channels)
        .fetch_one(&mut *connection)
        .await?;
    Ok(JsonBody(Recorded { samples }))
}

#[derive(Deserialize)]
pub struct Removal {
    ids: Vec<Uuid>,
    #[serde(default)]
    with_data: bool,
}

pub async fn delete(
    State(app): State<Shared>,
    Extension(login): Extension<Login>,
    JsonInput(Removal { ids, with_data }): JsonInput<Removal>,
) -> ApiResult<StatusCode> {
    let mut transaction = app.pools.requests.begin().await?;
    sqlx::query("SELECT FROM node WHERE type = 'ROOT' ORDER BY id FOR NO KEY UPDATE").execute(&mut *transaction).await?;
    sqlx::query("SELECT FROM node WHERE id = ANY($1) OR type = 'COMMAND' ORDER BY id FOR UPDATE")
        .bind(&ids)
        .execute(&mut *transaction)
        .await?;
    let nodes = find_hidden(&mut *transaction, Some(&ids)).await?;
    let has_more: bool = sqlx::query_scalar("SELECT EXISTS (SELECT FROM node WHERE parent_id = ANY($1) AND id <> ALL($1))")
        .bind(&ids)
        .fetch_one(&mut *transaction)
        .await?;
    if has_more || nodes.len() != ids.iter().collect::<HashSet<_>>().len() {
        return Err(ApiError::conflict("The archive has changed in the meantime. Nothing was deleted."));
    }
    let (devices, mut channels) = sources(&nodes);
    let types: HashSet<NodeType> = nodes.iter().map(|node| node.node_type).collect();
    if let Some(Archived { node, used_by: Some(device) }) = find_users(&app, nodes).into_iter().find(|node| node.used_by.is_some()) {
        return Err(ApiError::conflict(format!("{} is in use, because {device} is connected. Nothing was deleted.", node.name)));
    }

    sqlx::query(
        "UPDATE node SET updated_at = $2, content = jsonb_set(content, '{devices}', (
             SELECT coalesce(jsonb_agg(device), '[]') FROM jsonb_array_elements_text(content->'devices') AS device WHERE device <> ALL($1)
         )) WHERE type = 'COMMAND' AND content->'devices' ?| $1",
    )
    .bind(&devices)
    .bind(nodes::now())
    .execute(&mut *transaction)
    .await?;
    sqlx::query("DELETE FROM node WHERE id = ANY($1)").bind(&ids).execute(&mut *transaction).await?;
    remove_shared(&mut transaction, &ids, &mut channels).await?;
    let has_sources = !devices.is_empty() || !channels.is_empty();
    if with_data && has_sources {
        storage::request(&mut transaction, &login.user, false, &devices, &channels).await?;
    }
    transaction.commit().await?;
    tracing::info!("{} deleted {} archived nodes", login.user, ids.len());

    app.recorder.forget_tree();
    lock(&app.hub).forget_channels(&channels);
    lock(&app.events).forget_definitions(&channels);
    nodes::announce(&app, &types).await;
    app.storage.wake();
    Ok(StatusCode::NO_CONTENT)
}
