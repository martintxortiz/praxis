import type { CarbonIconType } from "@carbon/icons-react";

export const ROOT_ID = "__root__";

export type TreeItem = {
  id: string;
  name: string;
  icon?: CarbonIconType;
  mono?: boolean;
};

export interface TreeGroup<T = TreeNode> {
  id: string;
  name: string;
  children: readonly T[];
}

export type FolderNode = TreeGroup<FolderNode>;
export type TreeNode = TreeGroup | TreeItem;

export type TreeLayout = {
  /** nodeId -> overridden parent folder ID (or ROOT_ID for root) */
  parents: Record<string, string>;
  /** parentId (or ROOT_ID) -> ordered array of child node IDs */
  order: Record<string, string[]>;
};

export const EMPTY_TREE_LAYOUT: TreeLayout = {
  parents: {},
  order: {},
};

export type DropPosition = "before" | "inside" | "after";

export type DropTarget =
  | { kind: "node"; id: string; position: DropPosition }
  | { kind: "root" };

export type TreeIndex = {
  nodes: ReadonlyMap<string, TreeNode>;
  parentOf: ReadonlyMap<string, string>;
  childrenOf: ReadonlyMap<string, readonly string[]>;
  flatOrder: readonly string[];
  groupIds: readonly string[];
};

export type FlatNodeRow<T extends string = string> = {
  id: string;
  parent_id: string | null;
  name: string;
  type: "ROOT" | "GROUP" | T;
};

export function isGroup(node: TreeNode | undefined): node is TreeGroup {
  return !!node && "children" in node;
}

/** Build a single normalized index for O(1) lookups across layout, selection, and drag-and-drop. */
export function indexTree(nodes: readonly TreeNode[]): TreeIndex {
  const nodeMap = new Map<string, TreeNode>();
  const parentOf = new Map<string, string>();
  const childrenOf = new Map<string, string[]>();
  const flatOrder: string[] = [];
  const groupIds: string[] = [];

  const visit = (list: readonly TreeNode[], parentId: string) => {
    const ids: string[] = [];
    for (const node of list) {
      nodeMap.set(node.id, node);
      parentOf.set(node.id, parentId);
      ids.push(node.id);
      flatOrder.push(node.id);
      if (isGroup(node)) {
        groupIds.push(node.id);
        visit(node.children, node.id);
      }
    }
    childrenOf.set(parentId, ids);
  };

  visit(nodes, ROOT_ID);
  return { nodes: nodeMap, parentOf, childrenOf, flatOrder, groupIds };
}

/** Ancestor groups from root down to the node's immediate parent. */
export function ancestorsOf(index: TreeIndex, id: string): TreeGroup[] {
  const result: TreeGroup[] = [];
  let current = index.parentOf.get(id);
  while (current && current !== ROOT_ID) {
    const parent = index.nodes.get(current);
    if (isGroup(parent)) result.push(parent);
    current = index.parentOf.get(current);
  }
  return result.reverse();
}

export function getVisibleIds(
  nodes: readonly TreeNode[],
  openIds: ReadonlySet<string>,
): string[] {
  const ids: string[] = [];
  const visit = (list: readonly TreeNode[]) => {
    for (const node of list) {
      ids.push(node.id);
      if (isGroup(node) && openIds.has(node.id)) {
        visit(node.children);
      }
    }
  };
  visit(nodes);
  return ids;
}

export function toFolderTree(nodes: readonly TreeNode[]): FolderNode[] {
  return nodes.filter(isGroup).map((node) => ({
    id: node.id,
    name: node.name,
    children: toFolderTree(node.children),
  }));
}

export function hasFolder(node: FolderNode | null, id: string): boolean {
  return (
    !!node &&
    (node.id === id || node.children.some((child) => hasFolder(child, id)))
  );
}

export function findTreeItem(
  nodes: readonly TreeNode[],
  id: string,
): TreeItem | null {
  for (const node of nodes) {
    if (isGroup(node)) {
      const found = findTreeItem(node.children, id);
      if (found) return found;
    } else if (node.id === id) {
      return node;
    }
  }
  return null;
}

export function filterTree<T extends TreeNode>(
  nodes: readonly T[],
  query: string,
): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...nodes];

  const visit = (list: readonly T[]): T[] =>
    list.flatMap((node) => {
      if (node.name.toLowerCase().includes(q)) return [node];
      if (!isGroup(node)) return [];
      const children = visit(node.children as readonly T[]);
      return children.length > 0 ? [{ ...node, children } as T] : [];
    });

  return visit(nodes);
}

/** Build a tree from flat API rows, preserving sibling order. */
export function buildTreeFromFlat<T extends string>(
  rows: readonly FlatNodeRow<T>[],
  iconForType: (type: T) => CarbonIconType | undefined,
): { rootId: string | null; rootLabel: string; tree: TreeNode[] } {
  const byParent = new Map<string, TreeNode[]>();
  const root = rows.find((row) => row.type === "ROOT");
  const childrenOf = (id: string) => {
    let list = byParent.get(id);
    if (!list) byParent.set(id, (list = []));
    return list;
  };

  for (const { id, parent_id, name, type } of rows) {
    if (!parent_id || type === "ROOT") continue;
    childrenOf(parent_id).push(
      type === "GROUP"
        ? { id, name, children: childrenOf(id) }
        : { id, name, icon: iconForType(type) },
    );
  }

  return {
    rootId: root?.id ?? null,
    rootLabel: root?.name ?? "Workspaces",
    tree: root ? childrenOf(root.id) : [],
  };
}

export function normalizeTreeLayout(value: unknown): TreeLayout {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return EMPTY_TREE_LAYOUT;
  }
  const raw = value as { parents?: unknown; order?: unknown };
  const parents: Record<string, string> = {};
  if (raw.parents && typeof raw.parents === "object" && !Array.isArray(raw.parents)) {
    for (const [k, v] of Object.entries(raw.parents)) {
      if (typeof v === "string") parents[k] = v;
    }
  }
  const order: Record<string, string[]> = {};
  if (raw.order && typeof raw.order === "object" && !Array.isArray(raw.order)) {
    for (const [k, v] of Object.entries(raw.order)) {
      if (Array.isArray(v)) {
        order[k] = v.filter((item): item is string => typeof item === "string");
      }
    }
  }
  return { parents, order };
}

function hasCycle(nodeId: string, parentOf: ReadonlyMap<string, string>) {
  const seen = new Set<string>([nodeId]);
  let current = parentOf.get(nodeId);
  while (current && current !== ROOT_ID) {
    if (seen.has(current)) return true;
    seen.add(current);
    current = parentOf.get(current);
  }
  return false;
}

function isDescendant(
  candidateId: string,
  ancestorIds: ReadonlySet<string>,
  parentOf: ReadonlyMap<string, string>,
) {
  let current: string | undefined = candidateId;
  while (current && current !== ROOT_ID) {
    if (ancestorIds.has(current)) return true;
    current = parentOf.get(current);
  }
  return false;
}

function orderIds(
  ids: readonly string[],
  savedOrder: readonly string[] | undefined,
): string[] {
  if (!savedOrder || savedOrder.length === 0) return [...ids];
  const present = new Set(ids);
  const placed = new Set<string>();
  const result: string[] = [];

  for (const id of savedOrder) {
    if (present.has(id) && !placed.has(id)) {
      placed.add(id);
      result.push(id);
    }
  }
  for (const id of ids) {
    if (!placed.has(id)) result.push(id);
  }
  return result;
}

/** Apply local parent overrides and sibling ordering on top of a base tree. */
export function applyTreeLayout(
  baseTree: readonly TreeNode[],
  layout: TreeLayout,
  baseIndex?: TreeIndex,
): TreeNode[] {
  if (
    Object.keys(layout.parents).length === 0 &&
    Object.keys(layout.order).length === 0
  ) {
    return [...baseTree];
  }

  const base = baseIndex ?? indexTree(baseTree);
  const effectiveParents = new Map<string, string>();

  for (const [id, defaultParent] of base.parentOf) {
    const override = layout.parents[id];
    const validOverride =
      override === ROOT_ID ||
      (override !== undefined && isGroup(base.nodes.get(override)));
    effectiveParents.set(id, validOverride ? override : defaultParent);
  }

  // Break any cycle defensively if localStorage was edited or the backend changed.
  for (const [id, defaultParent] of base.parentOf) {
    if (hasCycle(id, effectiveParents)) {
      effectiveParents.set(id, defaultParent);
      if (hasCycle(id, effectiveParents)) {
        effectiveParents.set(id, ROOT_ID);
      }
    }
  }

  const grouped = new Map<string, string[]>();
  for (const id of base.flatOrder) {
    const parentId = effectiveParents.get(id) ?? ROOT_ID;
    let list = grouped.get(parentId);
    if (!list) grouped.set(parentId, (list = []));
    list.push(id);
  }

  const build = (parentId: string): TreeNode[] => {
    const rawIds = grouped.get(parentId);
    if (!rawIds || rawIds.length === 0) return [];
    return orderIds(rawIds, layout.order[parentId]).map((id) => {
      const node = base.nodes.get(id)!;
      return isGroup(node) ? { ...node, children: build(id) } : node;
    });
  };

  return build(ROOT_ID);
}

function resolveDraggedIds(draggedIds: readonly string[], current: TreeIndex) {
  const requested = new Set(draggedIds.filter((id) => current.nodes.has(id)));
  if (requested.size === 0) return [];

  // Preserve visual order and drop descendants whose ancestor is also dragged.
  return current.flatOrder.filter((id) => {
    if (!requested.has(id)) return false;
    let parent = current.parentOf.get(id);
    while (parent && parent !== ROOT_ID) {
      if (requested.has(parent)) return false;
      parent = current.parentOf.get(parent);
    }
    return true;
  });
}

function resolveDestinationParent(target: DropTarget, current: TreeIndex) {
  if (target.kind === "root") return ROOT_ID;
  const targetNode = current.nodes.get(target.id);
  if (!targetNode) return null;
  if (target.position === "inside") {
    return isGroup(targetNode) ? target.id : null;
  }
  return current.parentOf.get(target.id) ?? ROOT_ID;
}

type ResolvedMove = {
  moving: string[];
  movingSet: Set<string>;
  destParentId: string;
  newDestOrder: string[];
};

function resolveMove(
  current: TreeIndex,
  draggedIds: readonly string[],
  target: DropTarget,
): ResolvedMove | null {
  const moving = resolveDraggedIds(draggedIds, current);
  if (moving.length === 0) return null;

  const movingSet = new Set(moving);
  const destParentId = resolveDestinationParent(target, current);
  if (!destParentId) return null;

  if (
    destParentId !== ROOT_ID &&
    isDescendant(destParentId, movingSet, current.parentOf)
  ) {
    return null;
  }
  if (
    target.kind === "node" &&
    isDescendant(target.id, movingSet, current.parentOf)
  ) {
    return null;
  }

  const currentSiblings = current.childrenOf.get(destParentId) ?? [];
  const remainingSiblings = currentSiblings.filter((id) => !movingSet.has(id));

  let insertIndex = remainingSiblings.length;
  if (target.kind === "node" && target.position !== "inside") {
    const targetIdx = remainingSiblings.indexOf(target.id);
    if (targetIdx !== -1) {
      insertIndex = target.position === "before" ? targetIdx : targetIdx + 1;
    }
  }

  const newDestOrder = [
    ...remainingSiblings.slice(0, insertIndex),
    ...moving,
    ...remainingSiblings.slice(insertIndex),
  ];

  // Reject no-op drops where parents and sibling order stay identical.
  const sameParent = moving.every(
    (id) => (current.parentOf.get(id) ?? ROOT_ID) === destParentId,
  );
  if (
    sameParent &&
    newDestOrder.length === currentSiblings.length &&
    newDestOrder.every((id, i) => id === currentSiblings[i])
  ) {
    return null;
  }

  return { moving, movingSet, destParentId, newDestOrder };
}

export function canDropNodes(
  current: TreeIndex,
  draggedIds: readonly string[],
  target: DropTarget,
): boolean {
  return resolveMove(current, draggedIds, target) !== null;
}

/** Compute a pruned local TreeLayout after dropping `draggedIds` onto `target`. */
export function moveTreeNodes(
  base: TreeIndex,
  current: TreeIndex,
  layout: TreeLayout,
  draggedIds: readonly string[],
  target: DropTarget,
): TreeLayout | null {
  const move = resolveMove(current, draggedIds, target);
  if (!move) return null;

  const { moving, movingSet, destParentId, newDestOrder } = move;
  const nextParents: Record<string, string> = {};
  for (const [id, parentId] of Object.entries(layout.parents)) {
    if (
      base.nodes.has(id) &&
      (parentId === ROOT_ID || isGroup(base.nodes.get(parentId)))
    ) {
      nextParents[id] = parentId;
    }
  }

  const nextOrder: Record<string, string[]> = {};
  for (const [parentId, ids] of Object.entries(layout.order)) {
    if (parentId !== ROOT_ID && !isGroup(base.nodes.get(parentId))) continue;
    const valid = ids.filter((id) => base.nodes.has(id));
    if (valid.length > 0) nextOrder[parentId] = valid;
  }

  const affectedOldParents = new Set<string>();
  for (const id of moving) {
    const oldParent = current.parentOf.get(id) ?? ROOT_ID;
    if (oldParent !== destParentId) affectedOldParents.add(oldParent);

    const originalParent = base.parentOf.get(id) ?? ROOT_ID;
    if (destParentId === originalParent) {
      delete nextParents[id];
    } else {
      nextParents[id] = destParentId;
    }
  }

  for (const oldParent of affectedOldParents) {
    const remaining = (current.childrenOf.get(oldParent) ?? []).filter(
      (id) => !movingSet.has(id),
    );
    if (remaining.length > 0) {
      nextOrder[oldParent] = remaining;
    } else {
      delete nextOrder[oldParent];
    }
  }

  nextOrder[destParentId] = newDestOrder;
  return { parents: nextParents, order: nextOrder };
}
