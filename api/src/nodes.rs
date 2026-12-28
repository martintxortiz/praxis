//! Everything the user organises in a tree is a node: workspaces, channels, devices, and the folders they are in.

use std::collections::{HashMap, HashSet};

use axum::{Extension, Json as JsonBody, extract::State, http::StatusCode};
use chrono::{DateTime, SubsecRound, Utc};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value as Json;
use sqlx::{PgConnection, types::Json as Jsonb};
use uuid::Uuid;

use crate::{
    Shared,
    auth::Login,
    http::{ApiError, ApiResult, Json as JsonInput, Path, Query},
    protocol::{ChannelKey, DeviceId},
    rules::{DataType, NodeType, Priority, Tree, list},
};

pub type Content = serde_json::Map<String, Json>;

/// How many nodes one request can change.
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
    /// None for a ROOT only.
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

/// As exact as the database stores it, so that a node is the same after it is read back.
pub fn now() -> DateTime<Utc> {
    Utc::now().trunc_subsecs(6)
}

/// One column of several nodes. A query has at most 65,535 parameters, so each column is one parameter and not each value.
fn column<'a, T>(nodes: &'a [Node], read: impl Fn(&'a Node) -> T) -> Vec<T> {
    nodes.iter().map(read).collect()
}

/// Stores new nodes with one query.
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

/// Stores nodes that were changed. Lock them when reading, so that nobody else changes them in between.
pub async fn update(connection: &mut PgConnection, nodes: &[Node]) -> sqlx::Result<()> {
    // Content that is the same is not written again, because a schematic can have several MB.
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

/// Call this after nodes were changed and committed.
pub async fn announce(app: &Shared, types: &HashSet<NodeType>) {
    if types.iter().any(|node_type| matches!(node_type, NodeType::Group | NodeType::Command | NodeType::Device | NodeType::Data)) {
        app.catalog.refresh().await;
    }
    if types.contains(&NodeType::Device) {
        app.tree_changed.send_replace(()); // every open browser loads the trees again
    }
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

/// All nodes as a flat list, optionally filtered:
/// /nodes?tree=Workspaces             one tree, which is its ROOT and everything under it
/// /nodes?type=GROUP&type=SCHEMATIC   only these types
/// /nodes?archived=true               only archived nodes, which are left out otherwise
pub async fn list_nodes(State(app): State<Shared>, Query(query): Query<Vec<(String, String)>>) -> ApiResult<JsonBody<Vec<Node>>> {
    let filter = Filter::read(query)?;
    // Whatever is inside an archived GROUP is hidden along with it.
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
    Ok(JsonBody(nodes))
}

/// One node, also when it is archived.
pub async fn get_node(State(app): State<Shared>, Path(id): Path<Uuid>) -> ApiResult<JsonBody<Node>> {
    let node = sqlx::query_as("SELECT * FROM node WHERE id = $1").bind(id).fetch_optional(&app.pools.requests).await?;
    node.map(JsonBody).ok_or_else(|| ApiError::not_found("Node not found"))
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

/// Creates a node after checking that its tree allows the type. The API picks the ID of a new device.
pub async fn create_node(
    State(app): State<Shared>,
    Extension(login): Extension<Login>,
    JsonInput(input): JsonInput<NodeCreate>,
) -> ApiResult<(StatusCode, JsonBody<Node>)> {
    let NodeCreate { name, node_type, mut content, parent_id } = input;
    check_name(&name)?;
    let root: Option<String> = sqlx::query_scalar(
        "WITH RECURSIVE lineage AS (
             SELECT id, parent_id, name FROM node WHERE id = $1
             UNION
             SELECT node.id, node.parent_id, node.name FROM node JOIN lineage ON node.id = lineage.parent_id
         )
         SELECT name FROM lineage WHERE parent_id IS NULL",
    )
    .bind(parent_id)
    .fetch_optional(&app.pools.requests)
    .await?;
    let tree = root.as_deref().and_then(Tree::parse).ok_or_else(|| ApiError::invalid("Parent node not found"))?;
    if !tree.allows(node_type) {
        return Err(ApiError::invalid(format!("{node_type} is not allowed in {tree}")));
    }
    if node_type.is_channel() {
        if data_type(&content).is_none() {
            return Err(ApiError::invalid(format!("A channel needs a data type: {}", list(DataType::ALL))));
        }
        check_channel(node_type, &content, None)?;
        content.remove("devices"); // only devices change this list
    }
    if node_type == NodeType::Device {
        content.insert("key".into(), DeviceId::random().to_string().into());
    }

    let mut node = Node::new(node_type, name, content, parent_id, Some(login.user));
    node.updated_by.clone_from(&node.created_by);
    let mut connection = app.pools.requests.acquire().await?;
    insert(&mut connection, std::slice::from_ref(&node)).await?;
    drop(connection);
    announce(&app, &HashSet::from([node_type])).await;
    Ok((StatusCode::CREATED, JsonBody(node)))
}

/// Without this, null would mean the same as a field that is not there.
fn present<'de, T: Deserialize<'de>, D: Deserializer<'de>>(deserializer: D) -> Result<Option<T>, D::Error> {
    T::deserialize(deserializer).map(Some)
}

/// Only the fields that are there are changed.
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
    /// The `updated_at` of the version that these changes are based on. When it is not the newest anymore, nothing is changed.
    expected_updated_at: Option<DateTime<Utc>>,
}

#[derive(Deserialize)]
pub struct NodeChange {
    id: Uuid,
    #[serde(flatten)]
    update: NodeUpdate,
}

/// Changes one node, and returns it.
pub async fn update_node(
    State(app): State<Shared>,
    Extension(login): Extension<Login>,
    Path(id): Path<Uuid>,
    JsonInput(update): JsonInput<NodeUpdate>,
) -> ApiResult<JsonBody<Node>> {
    let node = change(&app, &login.user, vec![NodeChange { id, update }]).await?.pop();
    node.map(JsonBody).ok_or_else(|| ApiError::not_found("Node not found"))
}

/// Changes several nodes in the given order. All of the changes are made, or none.
pub async fn update_nodes(
    State(app): State<Shared>,
    Extension(login): Extension<Login>,
    JsonInput(changes): JsonInput<Vec<NodeChange>>,
) -> ApiResult<StatusCode> {
    if !(1..=MAX_CHANGES).contains(&changes.len()) {
        return Err(ApiError::invalid(format!("Send 1 to {MAX_CHANGES} changes")));
    }
    change(&app, &login.user, changes).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Returns the nodes as they are now.
async fn change(app: &Shared, user: &str, changes: Vec<NodeChange>) -> ApiResult<Vec<Node>> {
    let mut transaction = app.pools.requests.begin().await?;
    let mut parents = Parents::default();
    if changes.iter().any(|change| change.update.parent_id.is_some()) {
        // Moves wait for each other. Otherwise two at the same time could put two folders inside each other.
        sqlx::query("SELECT FROM node WHERE type = 'ROOT' ORDER BY id FOR NO KEY UPDATE").execute(&mut *transaction).await?;
        parents.0 = sqlx::query_as("SELECT id, parent_id FROM node").fetch_all(&mut *transaction).await?.into_iter().collect();
    }
    // Nobody else can change these nodes until the end. Always locked in the same order, to prevent deadlocks.
    let ids: Vec<Uuid> = changes.iter().map(|change| change.id).collect();
    let nodes: Vec<Node> = sqlx::query_as("SELECT * FROM node WHERE id = ANY($1) ORDER BY id FOR NO KEY UPDATE")
        .bind(ids)
        .fetch_all(&mut *transaction)
        .await?;
    let mut nodes: HashMap<Uuid, Node> = nodes.into_iter().map(|node| (node.id, node)).collect();
    let mut changed = HashSet::new();
    for NodeChange { id, update } in changes {
        let node = nodes.get_mut(&id).ok_or_else(|| ApiError::not_found("Node not found"))?;
        if apply(node, update, &mut parents)? {
            changed.insert(id);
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
        announce(app, &changed.iter().map(|node| node.node_type).collect()).await;
    }
    changed.extend(unchanged);
    Ok(changed)
}

/// The parent of every node. Only filled when something moves.
#[derive(Default)]
struct Parents(HashMap<Uuid, Option<Uuid>>);

impl Parents {
    /// The node, its parent, and so on up to the ROOT.
    fn lineage(&self, id: Uuid) -> impl Iterator<Item = Uuid> {
        std::iter::successors(Some(id), |id| self.0.get(id).copied().flatten()).take(self.0.len())
    }
}

/// Checks the changes and makes them, without saving. Returns whether anything is different.
fn apply(node: &mut Node, update: NodeUpdate, parents: &mut Parents) -> ApiResult<bool> {
    if node.node_type == NodeType::Root {
        return Err(ApiError::invalid("Root nodes cannot be modified"));
    }
    if update.expected_updated_at.is_some_and(|expected| expected != node.updated_at) {
        return Err(ApiError::conflict("Someone else changed this at the same time. Try again."));
    }
    let mut is_changed = false;

    if let Some(parent) = update.parent_id.filter(|parent| node.parent_id != Some(*parent)) {
        if !parents.0.contains_key(&parent) {
            return Err(ApiError::invalid("Parent node not found"));
        }
        if parents.lineage(parent).any(|id| id == node.id) {
            return Err(ApiError::invalid("Cannot move a node into itself or its descendant"));
        }
        if parents.lineage(parent).last() != parents.lineage(node.id).last() {
            return Err(ApiError::invalid("Cannot move a node to a different tree"));
        }
        parents.0.insert(node.id, Some(parent)); // the next change sees this one
        node.parent_id = Some(parent);
        is_changed = true;
    }

    if let Some(mut content) = update.content {
        if node.node_type.is_channel() {
            // Channels from before data types existed can still get one.
            let has_type = node.content.get("type").is_some_and(|old| !old.is_null());
            if content.get("type") != node.content.get("type") && (has_type || data_type(&content).is_none()) {
                return Err(ApiError::invalid("The data type of a channel cannot be changed"));
            }
            check_channel(node.node_type, &content, node.content.get("key"))?;
            // Only devices change this list. Another one may have registered after the user read the content that is sent back here.
            content.remove("devices");
            if let Some(devices) = node.content.get("devices") {
                content.insert("devices".into(), devices.clone());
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

/// The trees show nothing else of a node, so one without a name could not be found again.
fn check_name(name: &str) -> ApiResult<()> {
    if name.trim().is_empty() { Err(ApiError::invalid("Name is required")) } else { Ok(()) }
}

/// The data type of a channel, or None when it has no valid one.
fn data_type(content: &Content) -> Option<DataType> {
    content.get("type").and_then(Json::as_str).and_then(DataType::parse)
}

/// Checks the priority and the key. A key that did not change is accepted, because older ones may not follow the rules.
fn check_channel(node_type: NodeType, content: &Content, old_key: Option<&Json>) -> ApiResult<()> {
    let has_priority = content.get("priority").is_none_or(|priority| priority.as_str().and_then(Priority::parse).is_some());
    if node_type == NodeType::Command && !has_priority {
        return Err(ApiError::invalid(format!("The priority of a command is one of: {}", list(Priority::ALL))));
    }
    let key = content.get("key");
    if key != old_key && key.and_then(Json::as_str).and_then(ChannelKey::parse).is_none() {
        return Err(ApiError::invalid("The key of a channel can only contain letters, numbers and underscores"));
    }
    Ok(())
}

#[derive(Serialize)]
pub struct DeviceName {
    id: DeviceId,
    name: String,
}

/// Every device that is not archived. They are created, renamed and archived as nodes of the Devices tree.
pub async fn list_devices(State(app): State<Shared>) -> JsonBody<Vec<DeviceName>> {
    let catalog = app.catalog.get();
    let visible = catalog.devices.values().filter(|device| !device.is_archived);
    let mut devices: Vec<DeviceName> = visible.map(|device| DeviceName { id: device.id, name: device.name.clone() }).collect();
    devices.sort_unstable_by_key(|device| device.id);
    JsonBody(devices)
}

/// Also finds archived devices, because an ID is never used again.
pub async fn get_device(State(app): State<Shared>, Path(id): Path<DeviceId>) -> ApiResult<JsonBody<DeviceName>> {
    let catalog = app.catalog.get();
    let device = catalog.devices.get(&id).ok_or_else(|| ApiError::not_found("Device not found"))?;
    Ok(JsonBody(DeviceName { id, name: device.name.clone() }))
}
