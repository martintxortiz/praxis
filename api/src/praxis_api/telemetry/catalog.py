import logging
import threading
from typing import NamedTuple
from uuid import UUID

from sqlmodel import Session, col, select

from praxis_api.nodes.models import DataType, Node, NodeType, Priority

logger = logging.getLogger("uvicorn.error")

# Changes to other nodes cannot change a command. A GROUP can, because archiving it archives what is inside.
CATALOG_TYPES = {NodeType.GROUP, NodeType.COMMAND, NodeType.DEVICE}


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
    """Every command that is not archived, by key. Kept in memory, so that commands do not need the database.

    Whoever changes a node of CATALOG_TYPES has to call `refresh`. Changes made directly in the database need a restart.
    """

    def __init__(self) -> None:
        self.commands: dict[str, RegisteredCommand] = {}
        self.is_stale = True  # stays true when refreshing fails, so that it is tried again
        self._lock = threading.Lock()  # otherwise an older version could replace a newer one

    def refresh(self, session: Session) -> None:
        """Reads everything again. Commit the changes first."""
        with self._lock:
            self.is_stale = True
            nodes = session.exec(select(Node).where(col(Node.type).in_(CATALOG_TYPES)).order_by(col(Node.created_at))).all()
            self.commands = _read_commands({node.id: node for node in nodes})
            self.is_stale = False


def _read_commands(nodes: dict[UUID, Node]) -> dict[str, RegisteredCommand]:
    def is_archived(node: Node | None) -> bool:
        # Whatever is inside an archived GROUP is archived along with it. The ROOT is not in `nodes`, and never archived.
        while node is not None:
            if node.archived:
                return True
            node = nodes.get(node.parent_id) if node.parent_id else None
        return False

    devices = {
        node.content.get("key"): RegisteredDevice(str(node.content.get("key")), node.name, is_archived(node))
        for node in nodes.values()
        if node.type == NodeType.DEVICE
    }
    commands: dict[str, RegisteredCommand] = {}
    for node in nodes.values():
        if node.type != NodeType.COMMAND or is_archived(node):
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
