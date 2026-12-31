use std::collections::{HashMap, HashSet};

use axum::{Extension, extract::State, http::StatusCode};
use chrono::{DateTime, SubsecRound, Utc};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value as JsonValue;
use sqlx::{PgConnection, types::Json as Jsonb};
use uuid::Uuid;

use crate::{
    App, Shared,
    auth::Login,
    http::{ApiError, ApiResult, Json, Path, Query},
    protocol::{ChannelKey, DeviceId},
    rules::{DataType, NodeType, Priority, Tree, list},
};

pub type Content = serde_json::Map<String, JsonValue>;

const MAX_CHANGES: usize = 10_000;

#[derive(Serialize, sqlx::FromRow)]
pub struct Node {
    pub id: Uuid,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub created_by: Option<String>,
    pub updated_by: Option<String>,
    pub name: String,
    #[serde(rename = "type")]
    #[sqlx(rename = "type", try_from = "String")]
    pub node_type: NodeType,
    #[sqlx(json)]
    pub content: Content,
    pub parent_id: Option<Uuid>,
    pub archived: bool,
}

impl Node {
    pub fn new(node_type: NodeType, name: String, content: Content, parent_id: Uuid, created_by: Option<String>) -> Self {
        let now = now();
        Self {
            id: Uuid::new_v4(),
            created_at: now,
            updated_at: now,
            created_by,
            updated_by: None,
            name,
            node_type,
            content,
            parent_id: Some(parent_id),
            archived: false,
        }
    }
}

pub fn now() -> DateTime<Utc> {
    Utc::now().trunc_subsecs(6)
}

fn column<'a, T>(nodes: &'a [Node], read: impl Fn(&'a Node) -> T) -> Vec<T> {
    nodes.iter().map(read).collect()
}

pub async fn insert(connection: &mut PgConnection, nodes: &[Node]) -> sqlx::Result<()> {
    sqlx::query(
        "INSERT INTO node (id, created_at, updated_at, created_by, updated_by, name, type, content, parent_id, archived)
         SELECT * FROM unnest($1::uuid[], $2::timestamptz[], $3::timestamptz[], $4::text[], $5::text[], $6::text[], $7::text[], $8::jsonb[],
             $9::uuid[], $10::bool[])",
    )
    .bind(column(nodes, |node| node.id))
    .bind(column(nodes, |node| node.created_at))
    .bind(column(nodes, |node| node.updated_at))
    .bind(column(nodes, |node| node.created_by.as_deref()))
    .bind(column(nodes, |node| node.updated_by.as_deref()))
    .bind(column(nodes, |node| node.name.as_str()))
    .bind(column(nodes, |node| node.node_type.as_str()))
    .bind(column(nodes, |node| Jsonb(&node.content)))
    .bind(column(nodes, |node| node.parent_id))
    .bind(column(nodes, |node| node.archived))
    .execute(connection)
    .await?;
    Ok(())
}

pub async fn update(connection: &mut PgConnection, nodes: &[Node]) -> sqlx::Result<()> {
    sqlx::query(
        "UPDATE node SET updated_at = new.updated_at, updated_by = new.updated_by, name = new.name, parent_id = new.parent_id,
             archived = new.archived, content = CASE WHEN node.content = new.content THEN node.content ELSE new.content END
         FROM unnest($1::uuid[], $2::timestamptz[], $3::text[], $4::text[], $5::jsonb[], $6::uuid[], $7::bool[])
             AS new (id, updated_at, updated_by, name, content, parent_id, archived)
         WHERE node.id = new.id",
    )
    .bind(column(nodes, |node| node.id))
    .bind(column(nodes, |node| node.updated_at))
    .bind(column(nodes, |node| node.updated_by.as_deref()))
    .bind(column(nodes, |node| node.name.as_str()))
    .bind(column(nodes, |node| Jsonb(&node.content)))
    .bind(column(nodes, |node| node.parent_id))
    .bind(column(nodes, |node| node.archived))
    .execute(connection)
    .await?;
    Ok(())
}

pub async fn announce(app: &App, types: &HashSet<NodeType>) {
    if types.iter().any(|kind| !matches!(kind, NodeType::Table | NodeType::Virtual)) {
        app.catalog.refresh().await;
    }
    app.tree_changed.send_replace(());
}

// Manual creation and device registration must agree on who creates the first row for a key.
pub async fn lock_channels(connection: &mut PgConnection) -> sqlx::Result<()> {
    sqlx::query("SELECT FROM node WHERE type = 'ROOT' AND name = 'Channels' FOR NO KEY UPDATE").execute(connection).await?;
    Ok(())
}

pub async fn lock_roots(connection: &mut PgConnection) -> sqlx::Result<()> {
    sqlx::query("SELECT FROM node WHERE type = 'ROOT' ORDER BY id FOR NO KEY UPDATE").execute(connection).await?;
    Ok(())
}

#[derive(Default)]
struct Filter {
    tree: Option<Tree>,
    types: Vec<&'static str>,
    archived: bool,
}

impl Filter {
    fn read(query: Vec<(String, String)>) -> ApiResult<Self> {
        let mut filter = Self::default();
        for (name, value) in query {
            match name.as_str() {
                "tree" => {
                    filter.tree =
                        Some(Tree::parse(&value).ok_or_else(|| ApiError::invalid(format!("tree is one of: {}", list(Tree::ALL))))?)
                }
                "type" => {
                    let node_type =
                        NodeType::parse(&value).ok_or_else(|| ApiError::invalid(format!("type is one of: {}", list(NodeType::ALL))))?;
                    filter.types.push(node_type.as_str());
                }
                "archived" => {
                    filter.archived = match value.to_ascii_lowercase().as_str() {
                        "true" | "1" => true,
                        "false" | "0" => false,
                        _ => return Err(ApiError::invalid("archived is true or false")),
                    }
                }
                _ => {}
            }
        }
        Ok(filter)
    }
}

pub async fn list_nodes(State(app): State<Shared>, Query(query): Query<Vec<(String, String)>>) -> ApiResult<Json<Vec<Node>>> {
    let filter = Filter::read(query)?;
    let nodes = sqlx::query_as(
        "WITH RECURSIVE subtree AS (
             SELECT id FROM node WHERE type = 'ROOT' AND ($1::text IS NULL OR name = $1)
             UNION ALL
             SELECT node.id FROM node JOIN subtree ON node.parent_id = subtree.id WHERE $2 OR NOT node.archived
         )
         SELECT node.* FROM node JOIN subtree USING (id)
         WHERE node.archived = $2 AND (cardinality($3::text[]) = 0 OR node.type = ANY($3)) ORDER BY node.created_at, node.name",
    )
    .bind(filter.tree.map(Tree::as_str))
    .bind(filter.archived)
    .bind(filter.types)
    .fetch_all(&app.pools.requests)
    .await?;
    Ok(Json(nodes))
}

pub async fn get_node(State(app): State<Shared>, Path(id): Path<Uuid>) -> ApiResult<Json<Node>> {
    let node = sqlx::query_as("SELECT * FROM node WHERE id = $1").bind(id).fetch_optional(&app.pools.requests).await?;
    node.map(Json).ok_or_else(|| ApiError::not_found("Node not found"))
}

#[derive(Deserialize)]
pub struct NodeCreate {
    name: String,
    #[serde(rename = "type")]
    node_type: NodeType,
    #[serde(default)]
    content: Content,
    parent_id: Uuid,
}

pub async fn create_node(
    State(app): State<Shared>,
    Extension(login): Extension<Login>,
    Json(input): Json<NodeCreate>,
) -> ApiResult<(StatusCode, Json<Node>)> {
    let NodeCreate { name, node_type, mut content, parent_id } = input;
    check_name(&name)?;
    let (root, is_archived, parent_type): (Option<String>, bool, Option<String>) = sqlx::query_as(
        "WITH RECURSIVE lineage AS (
             SELECT id, parent_id, name, type, archived FROM node WHERE id = $1
             UNION
             SELECT node.id, node.parent_id, node.name, node.type, node.archived FROM node JOIN lineage ON node.id = lineage.parent_id
         )
         SELECT (SELECT name FROM lineage WHERE parent_id IS NULL),
                EXISTS (SELECT FROM lineage WHERE archived),
                (SELECT type FROM lineage WHERE id = $1)",
    )
    .bind(parent_id)
    .fetch_one(&app.pools.requests)
    .await?;
    let tree = root.as_deref().and_then(Tree::parse).ok_or_else(|| ApiError::invalid("Parent node not found"))?;
    if !matches!(parent_type.as_deref().and_then(NodeType::parse), Some(NodeType::Root | NodeType::Group)) {
        return Err(ApiError::invalid("Parent node must be a root or folder"));
    }
    if is_archived {
        return Err(ApiError::invalid("Cannot create a node inside an archived folder"));
    }
    if !tree.allows(node_type) {
        return Err(ApiError::invalid(format!("{node_type} is not allowed in {tree}")));
    }
    if node_type.is_channel() {
        if data_type(&content).is_none() {
            return Err(ApiError::invalid(format!("A channel needs a data type: {}", list(DataType::ALL))));
        }
        check_priority(node_type, &content)?;
        if let Some(key) = content.get("key")
            && key.as_str().and_then(ChannelKey::parse).is_none()
        {
            return Err(ApiError::invalid("The key of a channel can only contain letters, numbers and underscores"));
        }
        content.remove("devices");
    }
    if node_type == NodeType::Device {
        content.insert("key".into(), DeviceId::random().to_string().into());
    }

    let mut node = Node::new(node_type, name, content, parent_id, Some(login.user));
    node.updated_by.clone_from(&node.created_by);
    let mut transaction = app.pools.requests.begin().await?;
    if node_type.is_channel()
        && let Some(key) = node.content.get("key").and_then(JsonValue::as_str)
    {
        lock_channels(&mut transaction).await?;
        let exists: bool =
            sqlx::query_scalar("SELECT EXISTS (SELECT FROM node WHERE type IN ('DATA', 'COMMAND', 'VIRTUAL') AND content->>'key' = $1)")
                .bind(key)
                .fetch_one(&mut *transaction)
                .await?;
        if exists {
            return Err(ApiError::conflict(format!("The channel name {key} is in use. Check Channels and Archive.")));
        }
    }
    insert(&mut transaction, std::slice::from_ref(&node)).await?;
    transaction.commit().await?;
    announce(&app, &HashSet::from([node_type])).await;
    Ok((StatusCode::CREATED, Json(node)))
}

fn present<'de, T: Deserialize<'de>, D: Deserializer<'de>>(deserializer: D) -> Result<Option<T>, D::Error> {
    T::deserialize(deserializer).map(Some)
}

#[derive(Deserialize)]
pub struct NodeUpdate {
    #[serde(default, deserialize_with = "present")]
    name: Option<String>,
    #[serde(default, deserialize_with = "present")]
    parent_id: Option<Uuid>,
    #[serde(default, deserialize_with = "present")]
    content: Option<Content>,
    #[serde(default, deserialize_with = "present")]
    archived: Option<bool>,
    expected_updated_at: Option<DateTime<Utc>>,
}

#[derive(Deserialize)]
pub struct NodeChange {
    id: Uuid,
    #[serde(flatten)]
    update: NodeUpdate,
}

pub async fn update_node(
    State(app): State<Shared>,
    Extension(login): Extension<Login>,
    Path(id): Path<Uuid>,
    Json(update): Json<NodeUpdate>,
) -> ApiResult<Json<Node>> {
    let node = change(&app, &login.user, vec![NodeChange { id, update }]).await?.pop();
    node.map(Json).ok_or_else(|| ApiError::not_found("Node not found"))
}

pub async fn update_nodes(
    State(app): State<Shared>,
    Extension(login): Extension<Login>,
    Json(changes): Json<Vec<NodeChange>>,
) -> ApiResult<StatusCode> {
    if !(1..=MAX_CHANGES).contains(&changes.len()) {
        return Err(ApiError::invalid(format!("Send 1 to {MAX_CHANGES} changes")));
    }
    change(&app, &login.user, changes).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn change(app: &App, user: &str, changes: Vec<NodeChange>) -> ApiResult<Vec<Node>> {
    let mut transaction = app.pools.requests.begin().await?;
    let mut parents = Parents::default();
    if changes.iter().any(|change| change.update.parent_id.is_some()) {
        lock_roots(&mut transaction).await?;
        let rows: Vec<(Uuid, Option<Uuid>, String)> =
            sqlx::query_as("SELECT id, parent_id, type FROM node").fetch_all(&mut *transaction).await?;
        for (id, parent_id, node_type) in rows {
            parents.0.insert(id, parent_id);
            if matches!(NodeType::parse(&node_type), Some(NodeType::Root | NodeType::Group)) {
                parents.1.insert(id);
            }
        }
    }
    let ids: Vec<Uuid> = changes.iter().map(|change| change.id).collect();
    let nodes: Vec<Node> = sqlx::query_as("SELECT * FROM node WHERE id = ANY($1) ORDER BY id FOR NO KEY UPDATE")
        .bind(ids)
        .fetch_all(&mut *transaction)
        .await?;
    let mut nodes: HashMap<Uuid, Node> = nodes.into_iter().map(|node| (node.id, node)).collect();
    let mut changed = HashSet::new();
    let mut tree_changes = HashSet::new();
    for NodeChange { id, update } in changes {
        let node = nodes.get_mut(&id).ok_or_else(|| ApiError::not_found("Node not found"))?;
        // A canvas autosave changes no tree entry or command recipient.
        let canvas_only = matches!(node.node_type, NodeType::Schematic | NodeType::Grid)
            && update.name.is_none()
            && update.parent_id.is_none()
            && update.archived.is_none();
        if apply(node, update, &mut parents)? {
            changed.insert(id);
            if !canvas_only {
                tree_changes.insert(node.node_type);
            }
        }
    }

    let now = now();
    let (mut changed, unchanged): (Vec<Node>, Vec<Node>) = nodes.into_values().partition(|node| changed.contains(&node.id));
    if !changed.is_empty() {
        for node in &mut changed {
            node.updated_at = now;
            node.updated_by = Some(user.into());
        }
        update(&mut transaction, &changed).await?;
        transaction.commit().await?;
        if !tree_changes.is_empty() {
            announce(app, &tree_changes).await;
        }
    }
    changed.extend(unchanged);
    Ok(changed)
}

#[derive(Default)]
struct Parents(HashMap<Uuid, Option<Uuid>>, HashSet<Uuid>);

impl Parents {
    fn lineage(&self, id: Uuid) -> impl Iterator<Item = Uuid> {
        std::iter::successors(Some(id), |id| self.0.get(id).copied().flatten()).take(self.0.len())
    }
}

fn apply(node: &mut Node, update: NodeUpdate, parents: &mut Parents) -> ApiResult<bool> {
    if node.node_type == NodeType::Root {
        return Err(ApiError::invalid("Root nodes cannot be modified"));
    }
    if update.expected_updated_at.is_some_and(|expected| expected != node.updated_at) {
        return Err(ApiError::conflict("This item changed. Reopen it to review the latest version before saving."));
    }
    let mut is_changed = false;

    if let Some(parent) = update.parent_id.filter(|parent| node.parent_id != Some(*parent)) {
        if !parents.0.contains_key(&parent) {
            return Err(ApiError::invalid("Parent node not found"));
        }
        if !parents.1.contains(&parent) {
            return Err(ApiError::invalid("Parent node must be a root or folder"));
        }
        if parents.lineage(parent).any(|id| id == node.id) {
            return Err(ApiError::invalid("Cannot move a node into itself or its descendant"));
        }
        if parents.lineage(parent).last() != parents.lineage(node.id).last() {
            return Err(ApiError::invalid("Cannot move a node to a different tree"));
        }
        parents.0.insert(node.id, Some(parent));
        node.parent_id = Some(parent);
        is_changed = true;
    }

    if let Some(mut content) = update.content {
        if node.node_type.is_channel() {
            let has_type = node.content.get("type").is_some_and(|old| !old.is_null());
            if content.get("type") != node.content.get("type") && (has_type || data_type(&content).is_none()) {
                return Err(ApiError::invalid("The data type of a channel cannot be changed"));
            }
            if content.get("key") != node.content.get("key") {
                return Err(ApiError::invalid("The key of a channel cannot be changed"));
            }
            check_priority(node.node_type, &content)?;
            match node.content.get("devices") {
                Some(devices) => {
                    content.insert("devices".into(), devices.clone());
                }
                None => {
                    content.remove("devices");
                }
            }
        }
        if node.node_type == NodeType::Device && content.get("key") != node.content.get("key") {
            return Err(ApiError::invalid("The ID of a device cannot be changed"));
        }
        is_changed |= node.content != content;
        node.content = content;
    }
    if let Some(name) = update.name {
        check_name(&name)?;
        is_changed |= node.name != name;
        node.name = name;
    }
    if let Some(archived) = update.archived {
        is_changed |= node.archived != archived;
        node.archived = archived;
    }
    Ok(is_changed)
}

fn check_name(name: &str) -> ApiResult<()> {
    if name.trim().is_empty() { Err(ApiError::invalid("Name is required")) } else { Ok(()) }
}

fn data_type(content: &Content) -> Option<DataType> {
    content.get("type").and_then(JsonValue::as_str).and_then(DataType::parse)
}

fn check_priority(node_type: NodeType, content: &Content) -> ApiResult<()> {
    let has_priority = content.get("priority").is_none_or(|priority| priority.as_str().and_then(Priority::parse).is_some());
    if node_type == NodeType::Command && !has_priority {
        return Err(ApiError::invalid(format!("The priority of a command is one of: {}", list(Priority::ALL))));
    }
    Ok(())
}

#[derive(Serialize)]
pub struct DeviceName {
    id: DeviceId,
    name: String,
}

pub async fn list_devices(State(app): State<Shared>) -> Json<Vec<DeviceName>> {
    let catalog = app.catalog.get();
    let visible = catalog.devices.iter().filter(|(_, device)| !device.is_archived);
    let mut devices: Vec<DeviceName> = visible.map(|(&id, device)| DeviceName { id, name: device.name.clone() }).collect();
    devices.sort_unstable_by_key(|device| device.id);
    Json(devices)
}

pub async fn get_device(State(app): State<Shared>, Path(id): Path<DeviceId>) -> ApiResult<Json<DeviceName>> {
    let catalog = app.catalog.get();
    let device = catalog.devices.get(&id).ok_or_else(|| ApiError::not_found("Device not found"))?;
    Ok(Json(DeviceName { id, name: device.name.clone() }))
}
