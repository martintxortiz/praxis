from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlmodel import Session, col, select

from praxis_api.db.engine import get_session
from praxis_api.nodes.models import (
    ALLOWED_TYPES,
    Node,
    NodeCreate,
    NodeType,
    NodeUpdate,
    Tree,
    get_tree,
    lineage,
)

SessionDep = Annotated[Session, Depends(get_session)]

nodes_router = APIRouter(prefix="/nodes", tags=["Nodes"])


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

    db_node = Node.model_validate(node, update={"updated_by": node.created_by})
    session.add(db_node)
    session.commit()
    session.refresh(db_node)
    return db_node


@nodes_router.patch("/{node_id}", response_model=Node)
def update_node(node_id: UUID, patch: NodeUpdate, session: SessionDep):
    db_node = get_node(node_id, session)
    if db_node.type == NodeType.ROOT:
        raise HTTPException(status_code=422, detail="Root nodes cannot be modified")

    updates = patch.model_dump(exclude_unset=True)
    if "parent_id" in updates and updates["parent_id"] != db_node.parent_id:
        parent = session.get(Node, updates["parent_id"])
        if parent is None:
            raise HTTPException(status_code=422, detail="Parent node not found")
        if db_node in lineage(session, parent):
            raise HTTPException(status_code=422, detail="Cannot move a node into itself or its descendant")
        if get_tree(session, parent) != get_tree(session, db_node):
            raise HTTPException(status_code=422, detail="Cannot move a node to a different tree")

    db_node.sqlmodel_update(updates)
    session.add(db_node)
    session.commit()
    session.refresh(db_node)
    return db_node
