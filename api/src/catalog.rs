use std::{
    collections::{HashMap, HashSet},
    sync::{
        Arc, PoisonError, RwLock,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

use serde::Deserialize;
use serde_json::Value as Json;
use sqlx::PgPool;
use uuid::Uuid;

use crate::{
    db,
    nodes::Content,
    protocol::{ChannelKey, DeviceId, EventDefinition},
    rules::{DataType, NodeType, Priority},
};

const GIVE_UP: Duration = Duration::from_secs(10);

pub struct Device {
    pub name: String,
    pub is_archived: bool,
}

pub struct Command {
    pub data_type: Option<DataType>,
    pub priority: Priority,
    pub devices: Vec<DeviceId>,
}

#[derive(Default)]
pub struct Catalog {
    pub commands: HashMap<ChannelKey, Command>,
    pub duplicate_commands: HashSet<ChannelKey>,
    pub workspaces: HashSet<Uuid>,
    pub devices: HashMap<DeviceId, Device>,
    pub events: HashMap<ChannelKey, EventDefinition>,
    pub archived_events: HashSet<ChannelKey>,
    pub channel_types: HashMap<ChannelKey, DataType>,
}

#[derive(sqlx::FromRow)]
struct Row {
    id: Uuid,
    name: String,
    #[sqlx(rename = "type", try_from = "String")]
    node_type: NodeType,
    #[sqlx(json)]
    content: Content,
    parent_id: Option<Uuid>,
    archived: bool,
}

impl Catalog {
    pub fn device_name(&self, id: DeviceId) -> String {
        self.devices.get(&id).map_or_else(|| format!("Device {id}"), |device| device.name.clone())
    }

    async fn load(pool: &PgPool) -> sqlx::Result<Self> {
        let rows: Vec<Row> = sqlx::query_as(
            "SELECT id, name, type, CASE WHEN type IN ('SCHEMATIC', 'GRID') THEN '{}'::jsonb ELSE content END AS content, parent_id, archived FROM node
             WHERE type IN ('GROUP', 'COMMAND', 'DEVICE', 'SCHEMATIC', 'GRID') OR (type = 'DATA' AND (content->>'event' IS NOT NULL OR content->>'type' IS NOT NULL))
             ORDER BY created_at",
        )
        .fetch_all(pool)
        .await?;
        Ok(Self::read(&rows))
    }

    fn read(rows: &[Row]) -> Self {
        let by_id: HashMap<Uuid, &Row> = rows.iter().map(|row| (row.id, row)).collect();
        let is_archived = |row: &Row| {
            let mut next = Some(row);
            for _ in 0..rows.len() {
                match next {
                    Some(row) if row.archived => return true,
                    Some(row) => next = row.parent_id.and_then(|id| by_id.get(&id).copied()),
                    None => break,
                }
            }
            false
        };

        let mut catalog = Self::default();
        for row in rows.iter().filter(|row| row.node_type == NodeType::Device) {
            if let Some(id) = row.content.get("key").and_then(Json::as_str).and_then(DeviceId::parse) {
                catalog.devices.insert(id, Device { name: row.name.clone(), is_archived: is_archived(row) });
            }
        }

        let mut visible_events = HashSet::new();
        let mut visible_types = HashSet::new();
        let mut command_keys = HashSet::new();
        for row in rows {
            let key = row.content.get("key").and_then(Json::as_str).and_then(ChannelKey::parse);
            match (row.node_type, key) {
                (NodeType::Data, Some(key)) => {
                    let archived = is_archived(row);
                    if let Some(Ok(data_type)) = row.content.get("type").map(DataType::deserialize)
                        && (!archived || !visible_types.contains(&key))
                    {
                        if !archived {
                            visible_types.insert(key.clone());
                        }
                        catalog.channel_types.insert(key.clone(), data_type);
                    }
                    if let Some(raw_event) = row.content.get("event") {
                        match EventDefinition::deserialize(raw_event) {
                            Ok(event) => {
                                if !archived {
                                    visible_events.insert(key.clone());
                                }
                                catalog.events.insert(key, event);
                            }
                            Err(_) => tracing::error!("The event {} in the tree is not valid", row.name),
                        }
                    }
                }
                (NodeType::Schematic | NodeType::Grid, _) if !is_archived(row) => {
                    catalog.workspaces.insert(row.id);
                }
                (NodeType::Command, Some(key)) if !is_archived(row) => {
                    // Older databases may hold two definitions with different priorities. Neither one is sent.
                    if !command_keys.insert(key.clone()) {
                        catalog.commands.remove(&key);
                        catalog.duplicate_commands.insert(key);
                        continue;
                    }
                    match catalog.read_command(&row.content) {
                        Some(command) => {
                            catalog.commands.insert(key, command);
                        }
                        None => tracing::error!("The command {key} in the tree is not valid"),
                    }
                }
                _ => {}
            }
        }
        catalog.archived_events = catalog.events.keys().filter(|key| !visible_events.contains(*key)).cloned().collect();
        catalog
    }

    fn read_command(&self, content: &Content) -> Option<Command> {
        let data_type = content.get("type").map(Option::<DataType>::deserialize).transpose().ok()?.flatten();
        let priority = content.get("priority").map(Option::<Priority>::deserialize).transpose().ok()?.flatten().unwrap_or(Priority::Normal);
        let devices = content.get("devices").map(Vec::<DeviceId>::deserialize).transpose().ok()?.unwrap_or_default();
        Some(Command {
            data_type,
            priority,
            devices: devices.into_iter().filter(|id| self.devices.get(id).is_some_and(|device| !device.is_archived)).collect(),
        })
    }
}

pub struct CatalogStore {
    pool: PgPool,
    current: RwLock<Arc<Catalog>>,
    is_stale: AtomicBool,
    turn: tokio::sync::Mutex<()>,
}

impl CatalogStore {
    pub async fn load(pool: PgPool) -> sqlx::Result<Self> {
        let current = RwLock::new(Arc::new(Catalog::load(&pool).await?));
        Ok(Self { pool, current, is_stale: AtomicBool::new(false), turn: tokio::sync::Mutex::new(()) })
    }

    pub fn get(&self) -> Arc<Catalog> {
        Arc::clone(&self.current.read().unwrap_or_else(PoisonError::into_inner))
    }

    pub fn is_stale(&self) -> bool {
        self.is_stale.load(Ordering::Relaxed)
    }

    pub async fn refresh(&self) {
        let _turn = self.turn.lock().await;
        match db::limit(GIVE_UP, Catalog::load(&self.pool)).await {
            Ok(catalog) => {
                *self.current.write().unwrap_or_else(PoisonError::into_inner) = Arc::new(catalog);
                self.is_stale.store(false, Ordering::Relaxed);
            }
            Err(error) => {
                self.is_stale.store(true, Ordering::Relaxed);
                tracing::error!("Could not read the commands, devices and events: {error}");
            }
        }
    }
}
