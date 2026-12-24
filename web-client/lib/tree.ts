import type { CarbonIconType } from "@carbon/icons-react";
import type { FlatNodeRow } from "./nodes";

export const ROOT_ID = "__root__";

export type TreeItem = {
  id: string;
  name: string;
  key?: string;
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

export type TreePrefs = {
  collapsed: string[];
  /** parentId (or ROOT_ID) -> ordered child IDs */
  order: Record<string, string[]>;
  /** Local parent overrides (static trees without a backend). */
  parents?: Record<string, string>;
};

export const EMPTY_TREE_PREFS: TreePrefs = { collapsed: [], order: {} };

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

export function isGroup(node: TreeNode | undefined): node is TreeGroup {
  return !!node && "children" in node;
}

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

export function ancestorsOf(index: TreeIndex, id: string): TreeGroup[] {
  const result: TreeGroup[] = [];
  for (let cur = index.parentOf.get(id); cur && cur !== ROOT_ID; cur = index.parentOf.get(cur)) {
    const parent = index.nodes.get(cur);
    if (isGroup(parent)) result.push(parent);
  }
  return result.reverse();
}

export function getVisibleIds(nodes: readonly TreeNode[], openIds: ReadonlySet<string>): string[] {
  const ids: string[] = [];
  const visit = (list: readonly TreeNode[]) => {
    for (const node of list) {
      ids.push(node.id);
      if (isGroup(node) && openIds.has(node.id)) visit(node.children);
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
  return !!node && (node.id === id || node.children.some((child) => hasFolder(child, id)));
}

export function pruneFolder(root: FolderNode, excludeId: string): FolderNode {
  return {
    ...root,
    children: root.children
      .filter((child) => child.id !== excludeId)
      .map((child) => pruneFolder(child, excludeId)),
  };
}

export function filterTree<T extends TreeNode>(
  nodes: readonly T[],
  query: string,
  rootLabel?: string,
): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...nodes];

  const isPathQuery = q.includes("/");
  const rootPrefix = rootLabel ? `/${rootLabel}` : "";

  const visit = (list: readonly T[], prefix: string): T[] =>
    list.flatMap((node) => {
      const path = prefix ? `${prefix}/${node.name}` : node.name;
      const matches =
        node.name.toLowerCase().includes(q) ||
        (!isGroup(node) && Boolean(node.key?.toLowerCase().includes(q))) ||
        (isPathQuery && path.toLowerCase().includes(q)) ||
        (isPathQuery && !isGroup(node) && Boolean(node.key) && `${prefix}/${node.key}`.toLowerCase().includes(q));

      if (matches) return [node];
      if (!isGroup(node)) return [];
      const children = visit(node.children as readonly T[], path);
      return children.length > 0 ? [{ ...node, children } as T] : [];
    });

  return visit(nodes, rootPrefix);
}

export function buildTreeFromFlat<T extends string>(
  rows: readonly FlatNodeRow<T>[],
  iconForType: (type: T) => CarbonIconType | undefined,
  options?: { mono?: boolean; defaultRootLabel?: string },
): { rootId: string | null; rootLabel: string; tree: TreeNode[] } {
  const byParent = new Map<string, TreeNode[]>();
  const root = rows.find((row) => row.type === "ROOT");
  const listFor = (id: string) => {
    let list = byParent.get(id);
    if (!list) byParent.set(id, (list = []));
    return list;
  };

  for (const { id, parent_id, name, key, type } of rows) {
    if (!parent_id || type === "ROOT") continue;
    listFor(parent_id).push(
      type === "GROUP"
        ? { id, name, children: listFor(id) }
        : {
            id,
            name,
            ...(key && { key }),
            icon: iconForType(type),
            ...(options?.mono && { mono: true }),
          },
    );
  }

  return {
    rootId: root?.id ?? null,
    rootLabel: root?.name ?? options?.defaultRootLabel ?? "Workspaces",
    tree: root ? listFor(root.id) : [],
  };
}

export function normalizeTreePrefs(value: unknown): TreePrefs {
  if (!value || typeof value !== "object" || Array.isArray(value)) return EMPTY_TREE_PREFS;
  const raw = value as Record<string, unknown>;

  const collapsed = Array.isArray(raw.collapsed)
    ? [...new Set(raw.collapsed.filter((id): id is string => typeof id === "string"))]
    : [];

  const order: Record<string, string[]> = {};
  if (raw.order && typeof raw.order === "object" && !Array.isArray(raw.order)) {
    for (const [k, v] of Object.entries(raw.order)) {
      if (Array.isArray(v)) {
        const valid = v.filter((id): id is string => typeof id === "string");
        if (valid.length > 0) order[k] = valid;
      }
    }
  }

  let parents: Record<string, string> | undefined;
  if (raw.parents && typeof raw.parents === "object" && !Array.isArray(raw.parents)) {
    for (const [k, v] of Object.entries(raw.parents)) {
      if (typeof v === "string") (parents ??= {})[k] = v;
    }
  }

  return parents ? { collapsed, order, parents } : { collapsed, order };
}

function orderIds(ids: readonly string[], saved: readonly string[] | undefined): string[] {
  if (!saved?.length) return [...ids];
  const present = new Set(ids);
  const placed = new Set<string>();
  const result: string[] = [];
  for (const id of saved) {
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

function hasCycle(id: string, parentOf: ReadonlyMap<string, string>) {
  const seen = new Set([id]);
  for (let cur = parentOf.get(id); cur && cur !== ROOT_ID; cur = parentOf.get(cur)) {
    if (seen.has(cur)) return true;
    seen.add(cur);
  }
  return false;
}

function isDescendant(
  id: string,
  ancestors: ReadonlySet<string>,
  parentOf: ReadonlyMap<string, string>,
) {
  for (let cur: string | undefined = id; cur && cur !== ROOT_ID; cur = parentOf.get(cur)) {
    if (ancestors.has(cur)) return true;
  }
  return false;
}

/** Apply saved sibling ordering (and optional local parent overrides) on top of a base tree. */
export function applyTreePrefs(
  baseTree: readonly TreeNode[],
  prefs: TreePrefs,
  allowParentOverrides = false,
): TreeNode[] {
  const hasOrder = Object.keys(prefs.order).length > 0;
  const hasParents = allowParentOverrides && Boolean(prefs.parents && Object.keys(prefs.parents).length);
  if (!hasOrder && !hasParents) return [...baseTree];

  const base = indexTree(baseTree);
  const parents = new Map<string, string>(base.parentOf);

  if (hasParents && prefs.parents) {
    for (const [id, defaultParent] of base.parentOf) {
      const override = prefs.parents[id];
      if (override === ROOT_ID || (override !== undefined && isGroup(base.nodes.get(override)))) {
        parents.set(id, override);
      }
      if (hasCycle(id, parents)) {
        parents.set(id, defaultParent);
        if (hasCycle(id, parents)) parents.set(id, ROOT_ID);
      }
    }
  }

  const grouped = new Map<string, string[]>();
  for (const id of base.flatOrder) {
    const parentId = parents.get(id) ?? ROOT_ID;
    let list = grouped.get(parentId);
    if (!list) grouped.set(parentId, (list = []));
    list.push(id);
  }

  const build = (parentId: string): TreeNode[] =>
    orderIds(grouped.get(parentId) ?? [], prefs.order[parentId]).map((id) => {
      const node = base.nodes.get(id)!;
      return isGroup(node) ? { ...node, children: build(id) } : node;
    });

  return build(ROOT_ID);
}

export type ResolvedDrop = {
  movingIds: string[];
  reparentedIds: string[];
  destParentId: string;
  nextOrder: Record<string, string[]>;
  nextParents?: Record<string, string>;
};

export function resolveDrop(
  current: TreeIndex,
  prefs: TreePrefs,
  draggedIds: readonly string[],
  target: DropTarget,
  options?: { baseIndex?: TreeIndex; localReparent?: boolean },
): ResolvedDrop | null {
  const requested = new Set(draggedIds.filter((id) => current.nodes.has(id)));
  const movingIds = current.flatOrder.filter(
    (id) => requested.has(id) && !isDescendant(current.parentOf.get(id) ?? ROOT_ID, requested, current.parentOf),
  );
  if (movingIds.length === 0) return null;

  const destParentId =
    target.kind === "root"
      ? ROOT_ID
      : target.position === "inside"
        ? isGroup(current.nodes.get(target.id)) ? target.id : null
        : current.nodes.has(target.id) ? (current.parentOf.get(target.id) ?? ROOT_ID) : null;
  if (!destParentId) return null;

  const movingSet = new Set(movingIds);
  if (
    (destParentId !== ROOT_ID && isDescendant(destParentId, movingSet, current.parentOf)) ||
    (target.kind === "node" && isDescendant(target.id, movingSet, current.parentOf))
  ) {
    return null;
  }

  const currentSiblings = current.childrenOf.get(destParentId) ?? [];
  const remaining = currentSiblings.filter((id) => !movingSet.has(id));
  let insertIdx = remaining.length;
  if (target.kind === "node" && target.position !== "inside") {
    const idx = remaining.indexOf(target.id);
    if (idx !== -1) insertIdx = target.position === "before" ? idx : idx + 1;
  }
  const newDestOrder = [...remaining.slice(0, insertIdx), ...movingIds, ...remaining.slice(insertIdx)];
  const reparentedIds = movingIds.filter((id) => (current.parentOf.get(id) ?? ROOT_ID) !== destParentId);

  if (
    reparentedIds.length === 0 &&
    newDestOrder.length === currentSiblings.length &&
    newDestOrder.every((id, i) => id === currentSiblings[i])
  ) {
    return null;
  }

  const nextOrder: Record<string, string[]> = {};
  for (const [parentId, ids] of Object.entries(prefs.order)) {
    if (parentId !== ROOT_ID && !isGroup(current.nodes.get(parentId))) continue;
    const valid = ids.filter((id) => current.nodes.has(id));
    if (valid.length > 0) nextOrder[parentId] = valid;
  }
  for (const oldParent of new Set(reparentedIds.map((id) => current.parentOf.get(id) ?? ROOT_ID))) {
    const kept = (current.childrenOf.get(oldParent) ?? []).filter((id) => !movingSet.has(id));
    if (kept.length > 0) nextOrder[oldParent] = kept;
    else delete nextOrder[oldParent];
  }
  nextOrder[destParentId] = newDestOrder;

  let nextParents: Record<string, string> | undefined;
  if (options?.localReparent) {
    const base = options.baseIndex ?? current;
    const parents: Record<string, string> = {};
    for (const [id, parentId] of Object.entries(prefs.parents ?? {})) {
      if (base.nodes.has(id) && (parentId === ROOT_ID || isGroup(base.nodes.get(parentId)))) {
        parents[id] = parentId;
      }
    }
    for (const id of movingIds) {
      if (destParentId === (base.parentOf.get(id) ?? ROOT_ID)) delete parents[id];
      else parents[id] = destParentId;
    }
    if (Object.keys(parents).length > 0) nextParents = parents;
  }

  return { movingIds, reparentedIds, destParentId, nextOrder, nextParents };
}

export type ArchivePlan = {
  reparent: { id: string; parent_id: string }[];
  archive: string[];
};

export function planArchiveNodes<T extends string>(
  rows: readonly FlatNodeRow<T>[],
  targetIds: readonly string[],
  recursive: boolean,
): ArchivePlan {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const childrenOf = new Map<string, string[]>();
  for (const row of rows) {
    if (!row.parent_id) continue;
    let list = childrenOf.get(row.parent_id);
    if (!list) childrenOf.set(row.parent_id, (list = []));
    list.push(row.id);
  }

  const validTargets = [
    ...new Set(targetIds.filter((id) => byId.get(id)?.type && byId.get(id)?.type !== "ROOT")),
  ];
  if (validTargets.length === 0) return { reparent: [], archive: [] };

  const walkAncestors = (id: string) => {
    const chain: string[] = [];
    const seen = new Set<string>();
    for (let cur = byId.get(id)?.parent_id; cur && !seen.has(cur); cur = byId.get(cur)?.parent_id) {
      seen.add(cur);
      chain.push(cur);
    }
    return chain;
  };
  const sortBottomUp = (ids: Iterable<string>) =>
    [...ids].sort((a, b) => walkAncestors(b).length - walkAncestors(a).length);

  if (recursive) {
    const archiveSet = new Set<string>();
    const collect = (id: string) => {
      if (archiveSet.has(id)) return;
      archiveSet.add(id);
      for (const childId of childrenOf.get(id) ?? []) collect(childId);
    };
    validTargets.forEach(collect);
    return { reparent: [], archive: sortBottomUp(archiveSet) };
  }

  const archiveSet = new Set(validTargets);
  const reparent: { id: string; parent_id: string }[] = [];
  for (const id of validTargets) {
    const nextParent = walkAncestors(id).find((ancestor) => !archiveSet.has(ancestor));
    if (!nextParent) continue;
    for (const childId of childrenOf.get(id) ?? []) {
      if (!archiveSet.has(childId)) reparent.push({ id: childId, parent_id: nextParent });
    }
  }

  return { reparent, archive: sortBottomUp(validTargets) };
}
