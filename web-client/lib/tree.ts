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

export type TreeEntry = {
  node: TreeNode;
  ancestors: readonly TreeGroup[];
};

export type CopyField = "name" | "path" | "id";

export type TreePrefs = {
  collapsed: string[];
  order: Record<string, string[]>;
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

export type ResolvedDrop = {
  movingIds: string[];
  reparentedIds: string[];
  destParentId: string;
  nextOrder: Record<string, string[]>;
  nextParents?: Record<string, string>;
};

export type ArchivePlan = {
  reparent: { id: string; parent_id: string }[];
  archive: string[];
};

const isObj = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === "object" && !Array.isArray(v);

function pushMap<K, V>(map: Map<K, V[]>, key: K, value: V) {
  let list = map.get(key);
  if (!list) map.set(key, (list = []));
  list.push(value);
}

function ancestorIds(
  start: string | null | undefined,
  getParent: (id: string) => string | null | undefined,
  stop?: string,
): string[] {
  const chain: string[] = [];
  const seen = new Set<string>();
  for (let cur = start; cur && cur !== stop && !seen.has(cur); cur = getParent(cur)) {
    seen.add(cur);
    chain.push(cur);
  }
  return chain;
}

export function isGroup(node: TreeNode | undefined): node is TreeGroup {
  return Boolean(node && "children" in node);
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
  return ancestorIds(index.parentOf.get(id), (cur) => index.parentOf.get(cur), ROOT_ID)
    .map((cur) => index.nodes.get(cur))
    .filter(isGroup)
    .reverse();
}

export function getVisibleIds(
  nodes: readonly TreeNode[],
  openIds: ReadonlySet<string> | ((id: string) => boolean),
): string[] {
  const isOpen = typeof openIds === "function" ? openIds : (id: string) => openIds.has(id);
  const ids: string[] = [];
  const visit = (list: readonly TreeNode[]) => {
    for (const node of list) {
      ids.push(node.id);
      if (isGroup(node) && isOpen(node.id)) visit(node.children);
    }
  };
  visit(nodes);
  return ids;
}

export function toFolderTree(nodes: readonly TreeNode[]): FolderNode[] {
  return nodes.filter(isGroup).map((n) => ({
    id: n.id,
    name: n.name,
    children: toFolderTree(n.children),
  }));
}

export function hasFolder(node: FolderNode | null, id: string): boolean {
  return Boolean(node && (node.id === id || node.children.some((c) => hasFolder(c, id))));
}

export function pruneFolder(root: FolderNode, excludeId: string): FolderNode {
  return {
    ...root,
    children: root.children.filter((c) => c.id !== excludeId).map((c) => pruneFolder(c, excludeId)),
  };
}

export function filterTree<T extends TreeNode>(
  nodes: readonly T[],
  query: string,
  rootLabel?: string,
): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...nodes];
  const isPath = q.includes("/");

  const visit = (list: readonly T[], prefix: string): T[] =>
    list.flatMap((node) => {
      const path = prefix ? `${prefix}/${node.name}` : node.name;
      const key = isGroup(node) ? undefined : node.key;
      const matches =
        node.name.toLowerCase().includes(q) ||
        Boolean(key?.toLowerCase().includes(q)) ||
        (isPath && (path.toLowerCase().includes(q) || Boolean(key && `${prefix}/${key}`.toLowerCase().includes(q))));

      if (matches) return [node];
      if (!isGroup(node)) return [];
      const children = visit(node.children as readonly T[], path);
      return children.length > 0 ? [{ ...node, children } as T] : [];
    });

  return visit(nodes, rootLabel ? `/${rootLabel}` : "");
}

export function filterFolderTree(root: FolderNode | null, query: string): FolderNode | null {
  const q = query.trim().toLowerCase();
  if (!root || !q) return root;
  const children = filterTree(root.children, query);
  if (children.length > 0) return { ...root, children };
  return root.name.toLowerCase().includes(q) ? { ...root, children: [] } : null;
}

export function buildTreeFromFlat<T extends string>(
  rows: readonly FlatNodeRow<T>[],
  iconForType: (type: T) => CarbonIconType | undefined,
  options?: { mono?: boolean; defaultRootLabel?: string },
): { rootId: string | null; rootLabel: string; tree: TreeNode[] } {
  const byParent = new Map<string, TreeNode[]>();
  const childrenOf = (id: string) => {
    let list = byParent.get(id);
    if (!list) byParent.set(id, (list = []));
    return list;
  };
  const root = rows.find((row) => row.type === "ROOT");

  for (const { id, parent_id, name, key, type } of rows) {
    if (!parent_id || type === "ROOT") continue;
    childrenOf(parent_id).push(
      type === "GROUP"
        ? { id, name, children: childrenOf(id) }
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
    tree: root ? childrenOf(root.id) : [],
  };
}

// ---------------------------------------------------------------------------
// Tree preferences & collapse helpers
// ---------------------------------------------------------------------------

export function normalizeTreePrefs(value: unknown): TreePrefs {
  if (!isObj(value)) return EMPTY_TREE_PREFS;

  const collapsed = Array.isArray(value.collapsed)
    ? [...new Set(value.collapsed.filter((id): id is string => typeof id === "string"))]
    : [];

  const order: Record<string, string[]> = {};
  if (isObj(value.order)) {
    for (const [k, v] of Object.entries(value.order)) {
      const valid = Array.isArray(v) ? v.filter((id): id is string => typeof id === "string") : [];
      if (valid.length > 0) order[k] = valid;
    }
  }

  let parents: Record<string, string> | undefined;
  if (isObj(value.parents)) {
    for (const [k, v] of Object.entries(value.parents)) {
      if (typeof v === "string") (parents ??= {})[k] = v;
    }
  }

  return parents ? { collapsed, order, parents } : { collapsed, order };
}

const MAX_COOKIE_VALUE_BYTES = 3800;

export const treePrefsCookieName = (scope: string) => `praxis_tree_${scope}`;

export function parseTreePrefsCookie(raw: string | undefined): TreePrefs {
  if (!raw) return EMPTY_TREE_PREFS;
  try {
    return normalizeTreePrefs(JSON.parse(decodeURIComponent(raw)));
  } catch {
    return EMPTY_TREE_PREFS;
  }
}

export function writeTreePrefsCookie(scope: string, prefs: TreePrefs) {
  if (typeof document === "undefined") return;
  try {
    const encoded = encodeURIComponent(JSON.stringify(prefs));
    if (encoded.length <= MAX_COOKIE_VALUE_BYTES) {
      document.cookie = `${treePrefsCookieName(scope)}=${encoded}; path=/; max-age=31536000; SameSite=Lax`;
    }
  } catch {}
}

export function toggleCollapsed(prefs: TreePrefs, id: string): TreePrefs {
  return {
    ...prefs,
    collapsed: prefs.collapsed.includes(id)
      ? prefs.collapsed.filter((x) => x !== id)
      : [...prefs.collapsed, id],
  };
}

export function expandCollapsed(prefs: TreePrefs, id: string): TreePrefs {
  return prefs.collapsed.includes(id)
    ? { ...prefs, collapsed: prefs.collapsed.filter((x) => x !== id) }
    : prefs;
}

function orderIds(ids: readonly string[], saved: readonly string[] | undefined): string[] {
  if (!saved?.length) return [...ids];
  const present = new Set(ids);
  const head = [...new Set(saved.filter((id) => present.has(id)))];
  const placed = new Set(head);
  return [...head, ...ids.filter((id) => !placed.has(id))];
}

function isUnder(id: string, ancestors: ReadonlySet<string>, parentOf: ReadonlyMap<string, string>) {
  return ancestorIds(id, (cur) => parentOf.get(cur), ROOT_ID).some((cur) => ancestors.has(cur));
}

function hasCycle(id: string, parentOf: ReadonlyMap<string, string>) {
  return ancestorIds(parentOf.get(id), (cur) => parentOf.get(cur), ROOT_ID).includes(id);
}

/** Applies saved sibling ordering (and optional local parent overrides) on top of a base tree. */
export function applyTreePrefs(
  baseTree: readonly TreeNode[],
  prefs: TreePrefs,
  allowParentOverrides = false,
): TreeNode[] {
  const hasOrder = Object.keys(prefs.order).length > 0;
  const hasParents = allowParentOverrides && Boolean(prefs.parents && Object.keys(prefs.parents).length);
  if (!hasOrder && !hasParents) return [...baseTree];

  const base = indexTree(baseTree);
  const parents = new Map(base.parentOf);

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
  for (const id of base.flatOrder) pushMap(grouped, parents.get(id) ?? ROOT_ID, id);

  const build = (parentId: string): TreeNode[] =>
    orderIds(grouped.get(parentId) ?? [], prefs.order[parentId]).map((id) => {
      const node = base.nodes.get(id)!;
      return isGroup(node) ? { ...node, children: build(id) } : node;
    });

  return build(ROOT_ID);
}

// ---------------------------------------------------------------------------
// Selection, clipboard formatting, and DnD helpers
// ---------------------------------------------------------------------------

export function toTreeEntries(index: TreeIndex, ids: readonly string[]): TreeEntry[] {
  return ids.flatMap((id) => {
    const node = index.nodes.get(id);
    return node ? [{ node, ancestors: ancestorsOf(index, id) }] : [];
  });
}

export function resolveSelectionTargets(
  index: TreeIndex,
  visibleIds: readonly string[],
  selectedIds: ReadonlySet<string>,
  rowId?: string,
): TreeEntry[] {
  const ids =
    selectedIds.size > 0 && (!rowId || selectedIds.has(rowId))
      ? visibleIds.filter((id) => selectedIds.has(id))
      : rowId ? [rowId] : [];
  return toTreeEntries(index, ids);
}

export function selectTreeRange(
  visibleIds: readonly string[],
  anchorId: string | null,
  targetId: string,
  prevSelected: ReadonlySet<string>,
  additive: boolean,
): { selected: Set<string>; nextAnchor?: string } {
  const anchorIdx = anchorId ? visibleIds.indexOf(anchorId) : -1;
  const targetIdx = visibleIds.indexOf(targetId);
  if (anchorIdx === -1 || targetIdx === -1) {
    return { selected: new Set([targetId]), nextAnchor: targetId };
  }
  const [start, end] = anchorIdx < targetIdx ? [anchorIdx, targetIdx] : [targetIdx, anchorIdx];
  const range = visibleIds.slice(start, end + 1);
  return { selected: additive ? new Set([...prevSelected, ...range]) : new Set(range) };
}

export function stepVisibleId(
  visibleIds: readonly string[],
  focusedId: string | undefined,
  delta: 1 | -1,
): string | null {
  if (visibleIds.length === 0) return null;
  const curIdx = focusedId ? visibleIds.indexOf(focusedId) : -1;
  const nextIdx =
    curIdx === -1
      ? delta > 0 ? 0 : visibleIds.length - 1
      : Math.max(0, Math.min(visibleIds.length - 1, curIdx + delta));
  return visibleIds[nextIdx];
}

export function formatTreeEntries(
  entries: readonly TreeEntry[],
  field: CopyField,
  rootLabel: string,
) {
  return entries
    .map(({ node, ancestors }) =>
      field === "id"
        ? node.id
        : field === "path"
          ? `/${[rootLabel, ...ancestors.map((a) => a.name), node.name].join("/")}`
          : node.name,
    )
    .join("\n");
}

export function sameDropTarget(a: DropTarget | null, b: DropTarget | null) {
  if (a === b) return true;
  if (!a || !b || a.kind !== b.kind) return false;
  return a.kind === "root" || (b.kind === "node" && a.id === b.id && a.position === b.position);
}

export function computeDropPosition(
  node: TreeNode,
  isOpen: boolean,
  ratio: number,
): DropPosition {
  if (!isGroup(node)) return ratio < 0.5 ? "before" : "after";
  const expandedWithChildren = isOpen && node.children.length > 0;
  if (ratio < 0.25) return "before";
  if (!expandedWithChildren && ratio > 0.75) return "after";
  return "inside";
}

export function resolveDraggedIds(
  index: TreeIndex,
  id: string,
  selectedIds: ReadonlySet<string>,
): string[] {
  return selectedIds.has(id)
    ? index.flatOrder.filter((nodeId) => selectedIds.has(nodeId))
    : [id];
}

export function resolveDrop(
  current: TreeIndex,
  prefs: TreePrefs,
  draggedIds: readonly string[],
  target: DropTarget,
  options?: { baseIndex?: TreeIndex; localReparent?: boolean },
): ResolvedDrop | null {
  const requested = new Set(draggedIds.filter((id) => current.nodes.has(id)));
  const movingIds = current.flatOrder.filter(
    (id) => requested.has(id) && !isUnder(current.parentOf.get(id) ?? ROOT_ID, requested, current.parentOf),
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
    (destParentId !== ROOT_ID && isUnder(destParentId, movingSet, current.parentOf)) ||
    (target.kind === "node" && isUnder(target.id, movingSet, current.parentOf))
  ) {
    return null;
  }

  const siblings = current.childrenOf.get(destParentId) ?? [];
  const remaining = siblings.filter((id) => !movingSet.has(id));
  let insertIdx = remaining.length;
  if (target.kind === "node" && target.position !== "inside") {
    const idx = remaining.indexOf(target.id);
    if (idx !== -1) insertIdx = target.position === "before" ? idx : idx + 1;
  }
  const newDestOrder = [...remaining.slice(0, insertIdx), ...movingIds, ...remaining.slice(insertIdx)];
  const reparentedIds = movingIds.filter((id) => (current.parentOf.get(id) ?? ROOT_ID) !== destParentId);

  if (
    reparentedIds.length === 0 &&
    newDestOrder.length === siblings.length &&
    newDestOrder.every((id, i) => id === siblings[i])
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

export function planArchiveNodes<T extends string>(
  rows: readonly FlatNodeRow<T>[],
  targetIds: readonly string[],
  recursive: boolean,
): ArchivePlan {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const childrenOf = new Map<string, string[]>();
  for (const row of rows) {
    if (row.parent_id) pushMap(childrenOf, row.parent_id, row.id);
  }

  const validTargets = [
    ...new Set(targetIds.filter((id) => byId.get(id)?.type && byId.get(id)?.type !== "ROOT")),
  ];
  if (validTargets.length === 0) return { reparent: [], archive: [] };

  const getAncestors = (id: string) => ancestorIds(byId.get(id)?.parent_id, (cur) => byId.get(cur)?.parent_id);
  const sortBottomUp = (ids: Iterable<string>) => {
    const depth = new Map([...ids].map((id) => [id, getAncestors(id).length]));
    return [...depth.keys()].sort((a, b) => depth.get(b)! - depth.get(a)!);
  };

  if (recursive) {
    const archiveSet = new Set<string>();
    const collect = (id: string) => {
      if (archiveSet.has(id)) return;
      archiveSet.add(id);
      childrenOf.get(id)?.forEach(collect);
    };
    validTargets.forEach(collect);
    return { reparent: [], archive: sortBottomUp(archiveSet) };
  }

  const archiveSet = new Set(validTargets);
  const reparent: { id: string; parent_id: string }[] = [];
  for (const id of validTargets) {
    const nextParent = getAncestors(id).find((ancestor) => !archiveSet.has(ancestor));
    if (!nextParent) continue;
    for (const childId of childrenOf.get(id) ?? []) {
      if (!archiveSet.has(childId)) reparent.push({ id: childId, parent_id: nextParent });
    }
  }
  return { reparent, archive: sortBottomUp(validTargets) };
}
