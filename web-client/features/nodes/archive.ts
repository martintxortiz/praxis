import { LEAF_TYPES } from "../../lib/rules.ts";
import { formatCount, formatList, isRecord, isText } from "../../lib/values.ts";
import { TREE_NAMES, type NodeType, type TreeName } from "./node.ts";

const ARCHIVE_TYPES: Readonly<Record<TreeName, readonly NodeType[]>> = {
  Workspaces: [...LEAF_TYPES.Workspaces, "GROUP"],
  Channels: [...LEAF_TYPES.Channels, "GROUP"],
  Devices: [...LEAF_TYPES.Devices, "GROUP"],
};

export interface ArchivedNode {
  readonly id: string;
  readonly parentId: string;
  readonly tree: TreeName;
  readonly folders: readonly string[];
  readonly type: NodeType;
  readonly name: string;
  readonly key: string;
  readonly isArchived: boolean;
  readonly updatedAt: string;
  readonly usedBy: string | null;
}

export function readArchive(raw: unknown): ArchivedNode[] | null {
  if (!Array.isArray(raw)) return null;
  const nodes: ArchivedNode[] = [];
  for (const item of raw) {
    if (!isRecord(item)) return null;
    const { id, parent_id: parentId, folders, name, key, archived, updated_at: updatedAt, used_by: usedBy } = item;
    const tree = TREE_NAMES.find((other) => other === item.tree);
    const type = tree && ARCHIVE_TYPES[tree].find((other) => other === item.type);
    if (!isText(id) || !isText(parentId) || !type || typeof name !== "string" || !isText(updatedAt)) return null;
    if (!Array.isArray(folders) || !folders.every((folder) => typeof folder === "string")) return null;
    nodes.push({
      ...{ id, parentId, tree, folders, type, name, updatedAt },
      key: isText(key) ? key : "",
      isArchived: archived === true,
      usedBy: isText(usedBy) ? usedBy : null,
    });
  }
  return nodes;
}

function ancestorsOf(byId: ReadonlyMap<string, ArchivedNode>, startId: string): ArchivedNode[] {
  const path: ArchivedNode[] = [];
  const seen = new Set<string>();
  for (let current = byId.get(startId); current && !seen.has(current.id); current = byId.get(current.parentId)) {
    seen.add(current.id);
    path.push(current);
  }
  return path;
}

export function withContents(
  nodes: readonly ArchivedNode[],
  ids: readonly string[],
  byId: ReadonlyMap<string, ArchivedNode> = new Map(nodes.map((node) => [node.id, node])),
): ArchivedNode[] {
  const chosen = new Set(ids);
  return nodes.filter((node) => ancestorsOf(byId, node.id).some((ancestor) => chosen.has(ancestor.id) || chosen.has(ancestor.tree)));
}

export function planRestore(nodes: readonly ArchivedNode[], ids: readonly string[]) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const restored = withContents(nodes, ids, byId);
  const restoredIds = new Set(restored.map(({ id }) => id));
  const visibleParent = (parentId: string) => ancestorsOf(byId, parentId).at(-1)?.parentId ?? parentId;
  return restored.flatMap(({ id, parentId, isArchived }) => {
    const staysHidden = byId.has(parentId) && !restoredIds.has(parentId);
    if (!isArchived && !staysHidden) return [];
    return [{ id, archived: false, ...(staysHidden && { parent_id: visibleParent(parentId) }) }];
  });
}

interface DeletePlan {
  readonly deleted: readonly ArchivedNode[];
  readonly used: readonly ArchivedNode[];
}

export function planDelete(nodes: readonly ArchivedNode[], ids: readonly string[]): DeletePlan {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const chosen = withContents(nodes, ids, byId);
  const used = chosen.filter((node) => node.usedBy !== null);
  const staying = new Set<string>();
  for (const node of used) {
    for (const ancestor of ancestorsOf(byId, node.id)) staying.add(ancestor.id);
  }
  return { deleted: chosen.filter(({ id }) => !staying.has(id)), used };
}

export function describe(nodes: readonly ArchivedNode[]): string {
  const words = nodes.map(({ type, tree }) => (type === "GROUP" ? "folder" : tree.slice(0, -1).toLowerCase()));
  return formatList([...Map.groupBy(words, (word) => word)].map(([word, { length }]) => formatCount(length, word)));
}

export function describeUsed(used: readonly ArchivedNode[]): string {
  const [first, ...others] = used;
  if (others.length === 0)
    return `${first.name} will stay, because ${first.type === "DEVICE" ? "it is connected" : `${first.usedBy} still uses it`}.`;
  const isSameDevice = others.every(({ usedBy }) => usedBy === first.usedBy);
  return `${describe(used)} will stay, because ${isSameDevice ? `${first.usedBy} still uses` : "connected devices still use"} them.`;
}

export const hasData = ({ type, tree }: ArchivedNode) => type !== "GROUP" && tree !== "Workspaces";
