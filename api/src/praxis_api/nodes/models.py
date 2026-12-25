from enum import StrEnum
from typing import Any, Self
from uuid import UUID

from pydantic import model_validator
from sqlalchemy import JSON, Enum, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlmodel import Field, Session, SQLModel, select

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


class Tree(StrEnum):
    """Each tree gets a ROOT node with this name, created automatically on startup."""

    WORKSPACES = "Workspaces"
    CHANNELS = "Channels"


# What users may create inside each tree.
ALLOWED_TYPES: dict[Tree, set[NodeType]] = {
    Tree.WORKSPACES: {NodeType.GROUP, NodeType.SCHEMATIC, NodeType.GRID, NodeType.TABLE},
    Tree.CHANNELS: {NodeType.GROUP, NodeType.DATA, NodeType.COMMAND, NodeType.VIRTUAL},
}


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

    @model_validator(mode="after")
    def reject_null_required_fields(self) -> Self:
        for field in ("name", "parent_id", "content", "archived"):
            if field in self.model_fields_set and getattr(self, field) is None:
                raise ValueError(f"{field} cannot be null")
        return self


def create_roots(session: Session) -> None:
    existing = set(session.exec(select(Node.name).where(Node.type == NodeType.ROOT)).all())
    for tree in Tree:
        if tree not in existing:
            session.add(Node(name=tree, type=NodeType.ROOT))
    session.commit()


def get_tree(session: Session, node: Node) -> Tree:
    """Walk up to the ROOT node and return which tree `node` belongs to."""
    while node.parent_id is not None:
        parent = session.get(Node, node.parent_id)
        assert parent is not None  # guaranteed by the foreign key
        node = parent
    return Tree(node.name)


def has_ancestor(session: Session, node: Node, ancestor_id: UUID) -> bool:
    """Return True if `node` is `ancestor_id` or lies underneath it."""
    current: Node | None = node
    while current is not None:
        if current.id == ancestor_id:
            return True
        current = session.get(Node, current.parent_id) if current.parent_id is not None else None
    return False
