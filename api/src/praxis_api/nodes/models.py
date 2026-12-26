from collections.abc import Iterator
from enum import StrEnum
from random import randint
from typing import Any, Self
from uuid import UUID

from pydantic import AwareDatetime, model_validator
from sqlalchemy import JSON, Enum, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlmodel import Field, Session, SQLModel, col, select

from praxis_api.db.base import TableBase


class NodeType(StrEnum):
    ROOT = "ROOT"  # system-created top level of a tree, never created by users
    GROUP = "GROUP"
    SCHEMATIC = "SCHEMATIC"
    GRID = "GRID"
    TABLE = "TABLE"
    DATA = "DATA"
    COMMAND = "COMMAND"
    VIRTUAL = "VIRTUAL"
    DEVICE = "DEVICE"


class Tree(StrEnum):
    """Each tree gets a ROOT node with this name, created automatically on startup."""

    WORKSPACES = "Workspaces"
    CHANNELS = "Channels"
    DEVICES = "Devices"


class DataType(StrEnum):
    """What the values of a channel are, by its name in Python. Stored as `type` in the content of the channel."""

    FLOAT = "float"
    INT = "int"
    BOOL = "bool"
    STR = "str"

    def accepts(self, value: object) -> bool:
        # The same rule as in the device: True is not a number, and an int is fine where a float is expected.
        return type(value).__name__ == self or (self is DataType.FLOAT and type(value) is int)


class Priority(StrEnum):
    """Which command goes first when several wait for the same device. Stored as `priority` in the content of the command."""

    NORMAL = "normal"
    HIGH = "high"  # before the normal ones, but after the one that is running
    CRITICAL = "critical"  # immediately, beside the one that is running


CHANNEL_TYPES = {NodeType.DATA, NodeType.COMMAND, NodeType.VIRTUAL}

# What users may create inside each tree.
ALLOWED_TYPES: dict[Tree, set[NodeType]] = {
    Tree.WORKSPACES: {NodeType.GROUP, NodeType.SCHEMATIC, NodeType.GRID, NodeType.TABLE},
    Tree.CHANNELS: {NodeType.GROUP, *CHANNEL_TYPES},
    Tree.DEVICES: {NodeType.GROUP, NodeType.DEVICE},
}


def new_device_id() -> str:
    """10 digits, which JavaScript can still count exactly. Those that start with a 1 are never given out: the simulator has one."""
    return str(randint(2_000_000_000, 9_999_999_999))


class NodeBase(SQLModel):
    name: str
    # Stored as VARCHAR (not a native Postgres enum) so adding a type later needs no DB migration.
    type: NodeType = Field(sa_type=Enum(NodeType, native_enum=False, length=32), index=True)
    content: dict[str, Any] = Field(default_factory=dict, sa_type=JSON().with_variant(JSONB, "postgresql"))


class Node(NodeBase, TableBase, table=True):
    parent_id: UUID | None = Field(default=None, foreign_key="node.id", ondelete="CASCADE", index=True)
    archived: bool = Field(default=False, index=True, sa_column_kwargs={"server_default": text("false")})


class NodeCreate(NodeBase):
    parent_id: UUID  # required: users can only create inside an existing tree
    created_by: str | None = None


class NodeUpdate(SQLModel):
    name: str | None = None
    parent_id: UUID | None = None
    content: dict[str, Any] | None = None
    archived: bool | None = None
    updated_by: str | None = None
    # The `updated_at` of the version that these changes are based on. When it is not the newest anymore, nothing is changed.
    expected_updated_at: AwareDatetime | None = None

    @property
    def is_move(self) -> bool:
        return self.parent_id is not None

    @model_validator(mode="after")
    def reject_null_required_fields(self) -> Self:
        for field in ("name", "parent_id", "content", "archived"):
            if field in self.model_fields_set and getattr(self, field) is None:
                raise ValueError(f"{field} cannot be null")
        return self


class NodeChange(NodeUpdate):
    """One of several changes that are made together."""

    id: UUID


def create_roots(session: Session) -> None:
    existing = set(session.exec(select(Node.name).where(Node.type == NodeType.ROOT)).all())
    for tree in Tree:
        if tree not in existing:
            session.add(Node(name=tree, type=NodeType.ROOT))
    session.commit()


def find_device(session: Session, id: str) -> Node | None:
    """Also finds archived devices, because an ID is never used again."""
    return session.exec(select(Node).where(Node.type == NodeType.DEVICE, col(Node.content)["key"].as_string() == id)).first()


def lineage(session: Session, node: Node | None) -> Iterator[Node]:
    """`node`, its parent, and so on up to the ROOT."""
    while node is not None:
        yield node
        node = session.get(Node, node.parent_id) if node.parent_id is not None else None


def get_tree(session: Session, node: Node) -> Tree:
    *_, root = lineage(session, node)
    return Tree(root.name)
