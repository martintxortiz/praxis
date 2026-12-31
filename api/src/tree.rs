use std::collections::{HashMap, HashSet};

use serde_json::{Value as Json, json};
use sqlx::PgConnection;
use uuid::Uuid;

use crate::{
    nodes::{self, Content, Node},
    protocol::{ChannelDefinition, ChannelKey, Commands, DeviceId},
    rules::{DataType, NodeType, Tree},
};

pub async fn add_devices(connection: &mut PgConnection, devices: &HashSet<DeviceId>) -> sqlx::Result<bool> {
    let ids: Vec<String> = devices.iter().map(DeviceId::to_string).collect();
    let known: HashSet<String> = sqlx::query_scalar("SELECT content->>'key' FROM node WHERE type = 'DEVICE' AND content->>'key' = ANY($1)")
        .bind(&ids)
        .fetch_all(&mut *connection)
        .await?
        .into_iter()
        .collect();
    let unknown: Vec<String> = ids.into_iter().filter(|id| !known.contains(id)).collect();
    if unknown.is_empty() {
        return Ok(false);
    }
    let root = root(connection, Tree::Devices).await?;
    let new: Vec<Node> = unknown
        .into_iter()
        .map(|id| Node::new(NodeType::Device, format!("Device {id}"), content(json!({ "key": id })), root, Some(id)))
        .collect();
    nodes::insert(connection, &new).await?;
    Ok(true)
}

pub async fn update_channels(
    connection: &mut PgConnection,
    channels: &HashMap<&ChannelKey, DeviceId>,
    definitions: &HashMap<&ChannelKey, &ChannelDefinition>,
    types: &HashMap<&ChannelKey, DataType>,
) -> sqlx::Result<bool> {
    let keys: Vec<&str> = channels.keys().map(|key| key.as_str()).collect();
    let existing: Vec<Node> = sqlx::query_as(
        "SELECT * FROM node WHERE type IN ('DATA', 'COMMAND', 'VIRTUAL') AND content->>'key' = ANY($1) ORDER BY id FOR NO KEY UPDATE",
    )
    .bind(keys)
    .fetch_all(&mut *connection)
    .await?;

    let mut missing = channels.clone();
    let mut changed = Vec::new();
    for mut node in existing {
        let Some((key, _)) = node.content.get("key").and_then(Json::as_str).and_then(|key| channels.get_key_value(key)) else { continue };
        missing.remove(key);
        if node.node_type != NodeType::Data {
            continue;
        }
        let before = node.content.clone();
        let definition = definitions.get(key);
        if let Some(definition) = definition {
            if !definition.unit.is_empty() {
                node.content.insert("unit".into(), definition.unit.as_str().into());
            }
            node.content.remove("event");
            add_event(&mut node.content, definition);
        }
        let has_type = node.content.get("type").and_then(Json::as_str).is_some_and(|name| !name.is_empty());
        let is_defined = definition.is_some_and(|definition| definition.data_type.is_some());
        if let Some(data_type) = types.get(key).filter(|_| node.node_type != NodeType::Command && (is_defined || !has_type)) {
            node.content.insert("type".into(), data_type.as_str().into());
        }
        let is_renamed = definition.is_some() && node.name != key.as_str();
        if is_renamed {
            node.name = key.as_str().into();
        }
        if is_renamed || node.content != before {
            node.updated_at = nodes::now();
            changed.push(node);
        }
    }
    if !changed.is_empty() {
        nodes::update(connection, &changed).await?;
    }

    let mut missing: Vec<(&ChannelKey, DeviceId)> = missing.into_iter().collect();
    if missing.is_empty() {
        return Ok(!changed.is_empty());
    }
    missing.sort_unstable();
    let mut folders: HashMap<DeviceId, Uuid> = HashMap::new();
    let mut new = Vec::with_capacity(missing.len());
    for (key, device) in missing {
        let folder = match folders.get(&device) {
            Some(folder) => *folder,
            None => {
                let folder = device_folder(connection, device).await?;
                folders.insert(device, folder);
                folder
            }
        };
        let definition = definitions.get(key);
        let mut content = content(json!({ "key": key, "unit": definition.map_or("", |definition| &definition.unit) }));
        if let Some(data_type) = types.get(key) {
            content.insert("type".into(), data_type.as_str().into());
        }
        if let Some(definition) = definition {
            add_event(&mut content, definition);
        }
        new.push(Node::new(NodeType::Data, key.to_string(), content, folder, Some(device.to_string())));
    }
    nodes::insert(connection, &new).await?;
    Ok(true)
}

pub async fn update_commands(connection: &mut PgConnection, device: DeviceId, commands: &Commands) -> sqlx::Result<bool> {
    let id = device.to_string();
    let keys: Vec<&str> = commands.keys().map(ChannelKey::as_str).collect();
    let existing: Vec<Node> = sqlx::query_as(
        "SELECT * FROM node WHERE type = 'COMMAND' OR (type IN ('DATA', 'VIRTUAL') AND content->>'key' = ANY($1)) ORDER BY id FOR NO KEY UPDATE",
    )
    .bind(keys)
    .fetch_all(&mut *connection)
    .await?;
    let mut missing: HashMap<&ChannelKey, DataType> = commands.iter().map(|(key, data_type)| (key, *data_type)).collect();
    let mut changed = Vec::new();
    for mut node in existing {
        if node.node_type != NodeType::Command {
            if let Some(key) = node.content.get("key").and_then(Json::as_str) {
                missing.remove(key);
                tracing::warn!("Device {id} cannot register command {key} because a measurement uses that key");
            }
            continue;
        }
        let command = node.content.get("key").and_then(Json::as_str).and_then(|key| commands.get_key_value(key));
        let has_own = node
            .content
            .get("devices")
            .and_then(Json::as_array)
            .is_some_and(|devices| devices.iter().filter_map(Json::as_str).any(|other| other == id));
        if command.is_none() && !has_own {
            continue;
        }
        let before = node.content.clone();
        let mut devices: Vec<&str> = before
            .get("devices")
            .and_then(Json::as_array)
            .into_iter()
            .flatten()
            .filter_map(Json::as_str)
            .filter(|other| *other != id)
            .collect();
        if let Some((key, data_type)) = command {
            missing.remove(key);
            devices.push(&id);
            devices.sort_unstable();
            node.content.insert("type".into(), data_type.as_str().into());
        }
        node.content.insert("devices".into(), devices.into());
        if node.content != before {
            node.updated_at = nodes::now();
            changed.push(node);
        }
    }
    if !changed.is_empty() {
        nodes::update(connection, &changed).await?;
    }
    if missing.is_empty() {
        return Ok(!changed.is_empty());
    }
    let folder = device_folder(connection, device).await?;
    let mut new: Vec<Node> = missing
        .into_iter()
        .map(|(key, data_type)| {
            let content = content(json!({ "key": key, "type": data_type, "devices": [&id] }));
            Node::new(NodeType::Command, key.to_string(), content, folder, Some(id.clone()))
        })
        .collect();
    new.sort_unstable_by(|a, b| a.name.cmp(&b.name));
    nodes::insert(connection, &new).await?;
    Ok(true)
}

fn add_event(content: &mut Content, definition: &ChannelDefinition) {
    if let Some(event) = &definition.event {
        content.insert("event".into(), json!(event));
    }
}

fn content(fields: Json) -> Content {
    match fields {
        Json::Object(content) => content,
        _ => Content::new(),
    }
}

async fn device_folder(connection: &mut PgConnection, device: DeviceId) -> sqlx::Result<Uuid> {
    let id = device.to_string();
    let root = root(connection, Tree::Channels).await?;
    let folder: Option<Uuid> =
        sqlx::query_scalar("SELECT id FROM node WHERE type = 'GROUP' AND created_by = $1 AND parent_id = $2 AND NOT archived LIMIT 1")
            .bind(&id)
            .bind(root)
            .fetch_optional(&mut *connection)
            .await?;
    if let Some(folder) = folder {
        return Ok(folder);
    }
    let name: Option<String> = sqlx::query_scalar("SELECT name FROM node WHERE type = 'DEVICE' AND content->>'key' = $1")
        .bind(&id)
        .fetch_optional(&mut *connection)
        .await?;
    let folder = Node::new(NodeType::Group, name.unwrap_or_else(|| id.clone()), Content::new(), root, Some(id));
    nodes::insert(connection, std::slice::from_ref(&folder)).await?;
    Ok(folder.id)
}

async fn root(connection: &mut PgConnection, tree: Tree) -> sqlx::Result<Uuid> {
    sqlx::query_scalar("SELECT id FROM node WHERE type = 'ROOT' AND name = $1").bind(tree.as_str()).fetch_one(connection).await
}
