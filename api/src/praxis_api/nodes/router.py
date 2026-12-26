import re
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Body, Depends, HTTPException, Query
from pydantic import BaseModel
from sqlmodel import Session, col, select

from praxis_api.db.engine import get_session
from praxis_api.nodes.models import (
    ALLOWED_TYPES,
    CHANNEL_TYPES,
    DataType,
    Node,
    NodeChange,
    NodeCreate,
    NodeType,
    NodeUpdate,
    Priority,
    Tree,
    find_device,
    get_tree,
    lineage,
    new_device_id,
)
from praxis_api.telemetry.catalog import CATALOG_TYPES, catalog
from praxis_api.telemetry.hub import hub
from praxis_api.telemetry.models import CHANNEL_KEY

SessionDep = Annotated[Session, Depends(get_session)]

nodes_router = APIRouter(prefix="/nodes", tags=["Nodes"])
devices_router = APIRouter(prefix="/devices", tags=["Devices"])


class Device(BaseModel):
    id: int
    name: str


def _check_channel(type: NodeType, content: dict[str, Any], old_key: object = None) -> None:
    if type == NodeType.COMMAND and content.get("priority", Priority.NORMAL) not in list(Priority):
        raise HTTPException(status_code=422, detail=f"The priority of a command is one of: {', '.join(Priority)}")
    key = content.get("key")
    if key != old_key and not (isinstance(key, str) and re.fullmatch(CHANNEL_KEY, key)):
        raise HTTPException(status_code=422, detail="The key of a channel can only contain letters, numbers and underscores")


def _save(session: Session, *nodes: Node) -> None:
    types = {node.type for node in nodes}  # read first, because a commit makes the session forget them
    session.add_all(nodes)
    session.commit()
    if types & CATALOG_TYPES:
        catalog.refresh(session)
    if NodeType.DEVICE in types:
        hub.tree_version += 1  # every open browser loads the trees again


@nodes_router.get("", response_model=list[Node])
def list_nodes(
    session: SessionDep,
    tree: Tree | None = None,
    type: Annotated[list[NodeType] | None, Query()] = None,
    archived: bool = False,
):
    """All nodes as a flat list, optionally filtered:
    /nodes?tree=Workspaces             one tree (its ROOT and everything under it)
    /nodes?tree=Channels               the Channels tree
    /nodes?tree=Devices                the Devices tree
    /nodes?type=GROUP&type=SCHEMATIC   only these types
    /nodes?archived=true               only archived nodes (default: false)
    """
    roots = select(Node.id).where(col(Node.type) == NodeType.ROOT)
    if tree:
        roots = roots.where(col(Node.name) == tree)
    subtree = roots.cte(recursive=True)
    children = select(Node.id).where(col(Node.parent_id) == subtree.c.id)
    if not archived:
        # Whatever is inside an archived GROUP is hidden along with it.
        children = children.where(col(Node.archived).is_(False))
    subtree = subtree.union_all(children)

    query = select(Node).where(col(Node.id).in_(select(subtree.c.id)), col(Node.archived).is_(archived))
    if type:
        query = query.where(col(Node.type).in_(type))
    return session.exec(query.order_by(col(Node.created_at))).all()


@nodes_router.get("/{node_id}", response_model=Node)
def get_node(node_id: UUID, session: SessionDep):
    node = session.get(Node, node_id)
    if node is None:
        raise HTTPException(status_code=404, detail="Node not found")
    return node


@nodes_router.post("", response_model=Node, status_code=201)
def create_node(node: NodeCreate, session: SessionDep):
    parent = session.get(Node, node.parent_id)
    if parent is None:
        raise HTTPException(status_code=422, detail="Parent node not found")

    tree = get_tree(session, parent)
    if node.type not in ALLOWED_TYPES[tree]:
        raise HTTPException(status_code=422, detail=f"{node.type} is not allowed in {tree}")
    if node.type in CHANNEL_TYPES and node.content.get("type") not in list(DataType):
        raise HTTPException(status_code=422, detail=f"A channel needs a data type: {', '.join(DataType)}")
    if node.type in CHANNEL_TYPES:
        _check_channel(node.type, node.content)
        node.content.pop("devices", None)  # only devices change this list

    db_node = Node.model_validate(node, update={"updated_by": node.created_by})
    if db_node.type == NodeType.DEVICE:
        db_node.content = db_node.content | {"key": new_device_id()}
    _save(session, db_node)
    session.refresh(db_node)
    return db_node


@nodes_router.patch("", status_code=204)
def update_nodes(changes: Annotated[list[NodeChange], Body(min_length=1, max_length=10_000)], session: SessionDep) -> None:
    """Changes several nodes in the given order. All of the changes are made, or none."""
    nodes = _lock_nodes(session, {change.id for change in changes}, any(change.is_move for change in changes))
    for change in changes:
        _apply(session, nodes.get(change.id), change)
    _save(session, *nodes.values())


@nodes_router.patch("/{node_id}", response_model=Node)
def update_node(node_id: UUID, patch: NodeUpdate, session: SessionDep):
    db_node = _apply(session, _lock_nodes(session, {node_id}, patch.is_move).get(node_id), patch)
    _save(session, db_node)
    session.refresh(db_node)
    return db_node


def _lock_nodes(session: Session, ids: set[UUID], is_move: bool) -> dict[UUID, Node]:
    """Reads nodes, and lets nobody else change them until they are saved. Always in the same order, to prevent deadlocks."""
    if is_move:
        # Moves wait for each other. Otherwise two at the same time could put two folders inside each other, which never ends.
        roots = select(Node.id).where(col(Node.type) == NodeType.ROOT).order_by(col(Node.id))
        session.exec(roots.with_for_update(key_share=True)).all()
    query = select(Node).where(col(Node.id).in_(ids)).order_by(col(Node.id)).with_for_update(key_share=True)
    return {node.id: node for node in session.exec(query)}


def _apply(session: Session, db_node: Node | None, patch: NodeUpdate) -> Node:
    """Checks the changes and makes them, without saving."""
    if db_node is None:
        raise HTTPException(status_code=404, detail="Node not found")
    if db_node.type == NodeType.ROOT:
        raise HTTPException(status_code=422, detail="Root nodes cannot be modified")
    if patch.expected_updated_at is not None and patch.expected_updated_at != db_node.updated_at:
        raise HTTPException(status_code=409, detail="Someone else changed this at the same time. Try again.")

    updates = patch.model_dump(exclude_unset=True, exclude={"id", "expected_updated_at"})
    if "parent_id" in updates and updates["parent_id"] != db_node.parent_id:
        parent = session.get(Node, updates["parent_id"])
        if parent is None:
            raise HTTPException(status_code=422, detail="Parent node not found")
        if db_node in lineage(session, parent):
            raise HTTPException(status_code=422, detail="Cannot move a node into itself or its descendant")
        if get_tree(session, parent) != get_tree(session, db_node):
            raise HTTPException(status_code=422, detail="Cannot move a node to a different tree")

    if "content" in updates and db_node.type in CHANNEL_TYPES:
        old, new = db_node.content.get("type"), updates["content"].get("type")
        # Channels from before data types existed can still get one.
        if new != old and (old is not None or new not in list(DataType)):
            raise HTTPException(status_code=422, detail="The data type of a channel cannot be changed")
        _check_channel(db_node.type, updates["content"], db_node.content.get("key"))
        # Only devices change this list. Another one may have registered after the user read the content that is sent back here.
        updates["content"].pop("devices", None)
        if "devices" in db_node.content:
            updates["content"]["devices"] = db_node.content["devices"]
    if "content" in updates and db_node.type == NodeType.DEVICE and updates["content"].get("key") != db_node.content["key"]:
        raise HTTPException(status_code=422, detail="The ID of a device cannot be changed")

    db_node.sqlmodel_update(updates)
    return db_node


@devices_router.get("", response_model=list[Device])
def list_devices(session: SessionDep):
    """Every device that is not archived. They are created, renamed and archived as nodes of the Devices tree."""
    return [_read_device(node) for node in list_nodes(session, tree=Tree.DEVICES, type=[NodeType.DEVICE])]


@devices_router.get("/{device_id}", response_model=Device)
def get_device(device_id: int, session: SessionDep):
    node = find_device(session, str(device_id))
    if node is None:
        raise HTTPException(status_code=404, detail="Device not found")
    return _read_device(node)


def _read_device(node: Node) -> Device:
    return Device(id=int(node.content["key"]), name=node.name)
