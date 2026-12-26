import logging
import threading
from typing import NamedTuple
from uuid import UUID

from sqlmodel import Session, col, or_, select

from praxis_api.nodes.models import DataType, Node, NodeType, Priority
from praxis_api.telemetry.models import EventDefinition

logger = logging.getLogger("uvicorn.error")

# What is always read. Archiving a GROUP archives what is inside. Of the other channels, only the events are read.
READ_TYPES = {NodeType.GROUP, NodeType.COMMAND, NodeType.DEVICE}
CATALOG_TYPES = READ_TYPES | {NodeType.DATA}


class RegisteredDevice(NamedTuple):
    id: str
    name: str
    is_archived: bool


class RegisteredCommand(NamedTuple):
    key: str
    type: DataType | None  # None when no device ever registered it
    priority: Priority
    devices: tuple[RegisteredDevice, ...]


class CommandCatalog:
    """Every command that is not archived, by key, every device and every event. Kept in memory, so that commands do not need the database.

    Whoever changes a node of CATALOG_TYPES has to call `refresh`. Changes made directly in the database need a restart.
    """

    def __init__(self) -> None:
        self.commands: dict[str, RegisteredCommand] = {}
        self.devices: dict[str, RegisteredDevice] = {}  # by ID, also the archived ones
        self.events: dict[str, EventDefinition] = {}  # by channel, also the archived ones
        self.archived_events: set[str] = set()  # channels
        self.is_stale = True  # stays true when refreshing fails, so that it is tried again
        self._lock = threading.Lock()  # otherwise an older version could replace a newer one

    def refresh(self, session: Session) -> None:
        """Reads everything again. Commit the changes first."""
        with self._lock:
            self.is_stale = True
            is_event = col(Node.content)["event"].as_string().is_not(None)
            query = select(Node).where(or_(col(Node.type).in_(READ_TYPES), is_event)).order_by(col(Node.created_at))
            nodes = session.exec(query).all()
            by_id = {node.id: node for node in nodes}
            self.devices = _read_devices(by_id)
            self.commands = _read_commands(by_id, self.devices)
            self.events, self.archived_events = _read_events(by_id)
            self.is_stale = False

    def device_name(self, id: str) -> str:
        """A device that connects for the first time is not in the tree yet. This is the name that it will get."""
        device = self.devices.get(id)
        return device.name if device else f"Device {id}"


def _is_archived(node: Node | None, nodes: dict[UUID, Node]) -> bool:
    # Whatever is inside an archived GROUP is archived along with it. The ROOT is not in `nodes`, and never archived.
    while node is not None:
        if node.archived:
            return True
        node = nodes.get(node.parent_id) if node.parent_id else None
    return False


def _read_devices(nodes: dict[UUID, Node]) -> dict[str, RegisteredDevice]:
    devices = (
        RegisteredDevice(str(node.content.get("key")), node.name, _is_archived(node, nodes))
        for node in nodes.values()
        if node.type == NodeType.DEVICE
    )
    return {device.id: device for device in devices}


def _read_events(nodes: dict[UUID, Node]) -> tuple[dict[str, EventDefinition], set[str]]:
    events: dict[str, EventDefinition] = {}
    visible: set[str] = set()  # a channel can be in the tree twice, and then one that is not archived is enough
    for node in nodes.values():
        if node.type != NodeType.DATA:
            continue
        try:
            channel = str(node.content["key"])
            events[channel] = EventDefinition.model_validate(node.content["event"])
        except (KeyError, ValueError):  # one broken node must not take the other events down
            logger.exception("The event %s in the tree is not valid", node.name)
            continue
        if not _is_archived(node, nodes):
            visible.add(channel)
    return events, events.keys() - visible


def _read_commands(nodes: dict[UUID, Node], devices: dict[str, RegisteredDevice]) -> dict[str, RegisteredCommand]:
    commands: dict[str, RegisteredCommand] = {}
    for node in nodes.values():
        if node.type != NodeType.COMMAND or _is_archived(node, nodes):
            continue
        key = node.content.get("key")
        try:
            if key in commands and commands[key].devices:
                continue  # the same command is in the tree twice, and the other one works
            commands[key] = RegisteredCommand(
                key=key,
                type=DataType(node.content["type"]) if "type" in node.content else None,
                priority=Priority(node.content.get("priority", Priority.NORMAL)),
                devices=tuple(devices.get(id, RegisteredDevice(id, id, False)) for id in node.content.get("devices", [])),
            )
        except (TypeError, ValueError):  # one broken node must not take the other commands down
            logger.exception("The command %s in the tree is not valid", key)
    return commands


catalog = CommandCatalog()
