use std::collections::HashSet;

use axum::{Extension, extract::State, http::StatusCode};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    Shared,
    auth::Login,
    http::{ApiError, ApiResult, Json},
    lock, nodes,
    rules::NodeType,
    storage,
};

#[derive(Serialize, sqlx::FromRow)]
pub struct Archived {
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
    #[sqlx(skip)]
    used_by: Option<String>,
}

async fn find_hidden(executor: impl sqlx::PgExecutor<'_>, ids: Option<&[Uuid]>) -> sqlx::Result<Vec<Archived>> {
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

pub async fn list(State(app): State<Shared>) -> ApiResult<Json<Vec<Archived>>> {
    let mut nodes = find_hidden(&app.pools.requests, None).await?;
    let catalog = app.catalog.get();
    let hub = lock(&app.hub);
    for node in &mut nodes {
        let user = node.key.as_deref().and_then(|key| hub.user_of(node.node_type, key));
        node.used_by = user.map(|device| catalog.device_name(device));
    }
    Ok(Json(nodes))
}

fn sources(nodes: &[Archived]) -> (Vec<String>, Vec<String>) {
    let (mut devices, mut channels) = (Vec::new(), Vec::new());
    for node in nodes {
        if let Some(key) = &node.key {
            if node.node_type == NodeType::Device {
                devices.push(key.clone());
            } else {
                channels.push(key.clone());
            }
        }
    }
    (devices, channels)
}

async fn remove_shared(connection: &mut sqlx::PgConnection, deleted: &[Uuid], channels: &mut Vec<String>) -> sqlx::Result<()> {
    if channels.is_empty() {
        return Ok(());
    }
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

pub async fn count_recorded(State(app): State<Shared>, Json(Selection { ids }): Json<Selection>) -> ApiResult<Json<Recorded>> {
    if ids.is_empty() {
        return Ok(Json(Recorded { samples: 0 }));
    }
    let _turn = app.history_turns.acquire().await;
    let mut connection = app.pools.requests.acquire().await?;
    let (devices, mut channels) = sources(&find_hidden(&mut *connection, Some(&ids)).await?);
    remove_shared(&mut connection, &ids, &mut channels).await?;
    if devices.is_empty() && channels.is_empty() {
        return Ok(Json(Recorded { samples: 0 }));
    }
    let samples = sqlx::query_scalar("SELECT count(*) FROM sample WHERE device = ANY($1) OR channel = ANY($2)")
        .bind(devices)
        .bind(channels)
        .fetch_one(&mut *connection)
        .await?;
    Ok(Json(Recorded { samples }))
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
    Json(Removal { ids, with_data }): Json<Removal>,
) -> ApiResult<StatusCode> {
    if ids.is_empty() {
        return Ok(StatusCode::NO_CONTENT);
    }
    let mut transaction = app.pools.requests.begin().await?;
    nodes::lock_roots(&mut transaction).await?;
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
    {
        let catalog = app.catalog.get();
        let hub = lock(&app.hub);
        if let Some((node, device)) = nodes.iter().find_map(|node| Some((node, hub.user_of(node.node_type, node.key.as_deref()?)?))) {
            return Err(ApiError::conflict(format!(
                "{} is in use, because {} is connected. Nothing was deleted.",
                node.name,
                catalog.device_name(device)
            )));
        }
    }
    let (devices, mut channels) = sources(&nodes);
    let types: HashSet<NodeType> = nodes.iter().map(|node| node.node_type).collect();

    if !devices.is_empty() {
        sqlx::query(
            "UPDATE node SET updated_at = $2, content = jsonb_set(content, '{devices}', (
                 SELECT coalesce(jsonb_agg(device), '[]') FROM jsonb_array_elements_text(content->'devices') AS device WHERE device <> ALL($1)
             )) WHERE type = 'COMMAND' AND content->'devices' ?| $1",
        )
        .bind(&devices)
        .bind(nodes::now())
        .execute(&mut *transaction)
        .await?;
    }
    sqlx::query("DELETE FROM node WHERE id = ANY($1)").bind(&ids).execute(&mut *transaction).await?;
    remove_shared(&mut transaction, &ids, &mut channels).await?;
    let has_sources = !devices.is_empty() || !channels.is_empty();
    if with_data && has_sources {
        storage::request(&mut *transaction, &login.user, false, &devices, &channels).await?;
    }
    transaction.commit().await?;
    tracing::info!("{} deleted {} archived nodes", login.user, ids.len());

    app.recorder.forget_tree();
    if !channels.is_empty() {
        lock(&app.hub).forget_channels(&channels);
        lock(&app.events).forget_definitions(&channels);
    }
    nodes::announce(&app, &types).await;
    if with_data && has_sources {
        app.storage.wake();
    }
    Ok(StatusCode::NO_CONTENT)
}
