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

#[derive(Clone)]
pub struct Device {
    pub id: DeviceId,
    pub name: String,
    pub is_archived: bool,
}

#[derive(Clone)]
pub struct Command {
    pub data_type: Option<DataType>,
    pub priority: Priority,
    pub devices: Vec<Device>,
}

#[derive(Default)]
pub struct Catalog {
    pub commands: HashMap<ChannelKey, Command>,
    pub devices: HashMap<DeviceId, Device>,
    pub events: HashMap<ChannelKey, EventDefinition>,
    pub archived_events: HashSet<ChannelKey>,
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
            "SELECT id, name, type, content, parent_id, archived FROM node
             WHERE type IN ('GROUP', 'COMMAND', 'DEVICE') OR (type = 'DATA' AND content->>'event' IS NOT NULL) ORDER BY created_at",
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
                catalog.devices.insert(id, Device { id, name: row.name.clone(), is_archived: is_archived(row) });
            }
        }

        let mut visible_events = HashSet::new();
        for row in rows {
            let key = row.content.get("key").and_then(Json::as_str).and_then(ChannelKey::parse);
            match (row.node_type, key) {
                (NodeType::Data, Some(key)) => match row.content.get("event").map(EventDefinition::deserialize) {
                    Some(Ok(event)) => {
                        if !is_archived(row) {
                            visible_events.insert(key.clone());
                        }
                        catalog.events.insert(key, event);
                    }
                    _ => tracing::error!("The event {} in the tree is not valid", row.name),
                },
                (NodeType::Command, Some(key)) if !is_archived(row) => {
                    if catalog.commands.get(&key).is_some_and(|command| !command.devices.is_empty()) {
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
        #[derive(Deserialize)]
        struct Fields {
            #[serde(rename = "type")]
            data_type: Option<DataType>,
            priority: Option<Priority>,
            #[serde(default)]
            devices: Vec<DeviceId>,
        }
        let fields: Fields = serde_json::from_value(Json::Object(content.clone())).ok()?;
        let find = |id: DeviceId| self.devices.get(&id).cloned().unwrap_or_else(|| Device { id, name: id.to_string(), is_archived: false });
        Some(Command {
            data_type: fields.data_type,
            priority: fields.priority.unwrap_or(Priority::Normal),
            devices: fields.devices.into_iter().map(find).collect(),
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
