import { CHANNEL_KEY, DATA_TYPES, LEAF_TYPES, PRIORITIES } from "../../lib/rules.ts";
import { isRecord, isText } from "../../lib/values.ts";

export type DataType = (typeof DATA_TYPES)[number];
export type Priority = (typeof PRIORITIES)[number];

export type TreeName = keyof typeof LEAF_TYPES;
export const TREE_NAMES = Object.keys(LEAF_TYPES) as readonly TreeName[];
export type LeafType<T extends TreeName = TreeName> = (typeof LEAF_TYPES)[T][number];
export type NodeType = LeafType | "GROUP";

export interface Node<T extends TreeName = TreeName> {
  readonly id: string;
  readonly updatedAt: string;
  readonly parentId: string | null;
  readonly type: LeafType<T> | "GROUP" | "ROOT";
  readonly name: string;
  readonly key: string;
  readonly unit: string;
  readonly dataType: DataType | null;
  readonly deviceIds: readonly string[];
  readonly priority: Priority;
  readonly description: string;
}

export interface StoredNode {
  readonly id: string;
  readonly type: string;
  readonly isArchived: boolean;
  readonly content: Readonly<Record<string, unknown>>;
  readonly updatedAt: string;
}

type Leaf<T extends TreeName = TreeName> = Node<T> & { readonly type: LeafType<T> };

export const isChannelType = (type: unknown): type is LeafType<"Channels"> => LEAF_TYPES.Channels.some((other) => other === type);
export const hasUnit = (type: unknown, dataType: DataType) =>
  isChannelType(type) && type !== "COMMAND" && (dataType === "float" || dataType === "int");
export const isDataType = (type: unknown): type is DataType => DATA_TYPES.some((other) => other === type);
const isPriority = (priority: unknown): priority is Priority => PRIORITIES.some((other) => other === priority);
export const isLeaf = <T extends TreeName>(node: Node<T>): node is Leaf<T> => node.type !== "ROOT" && node.type !== "GROUP";

export const channelKey = (channel: Pick<Node, "id" | "key">) => channel.key || channel.id;

export const canSend = (node: Node): node is Node & { readonly dataType: DataType } =>
  node.type === "COMMAND" && node.dataType !== null && node.key !== "";
export const isSwitch = (node: Node) => canSend(node) && node.dataType === "bool";

export function commandDevices(command: Node, devices: readonly Node<"Devices">[]) {
  const ids = new Set(command.deviceIds);
  return devices.filter((node) => node.type === "DEVICE" && ids.has(node.key)).map(({ key, name }) => ({
    value: key,
    label: name.includes(key) ? name : `${key} · ${name}`,
  }));
}

export function readbackKey(nodes: readonly Node[], command: Pick<Node, "key">): string | undefined {
  if (!command.key.endsWith("_cmd")) return undefined;
  const expected = `${command.key.slice(0, -4)}_state`;
  return nodes.find((node) => node.type === "DATA" && node.key === expected)?.key;
}

export const toChannelKey = (text: string) => text.replace(/\s+/g, "_").replace(/[^A-Za-z0-9_]/g, "");
export const isChannelKey = (key: unknown): key is string => typeof key === "string" && CHANNEL_KEY.test(key);

export function readNodes<T extends TreeName>(raw: unknown, tree: T): Node<T>[] | null {
  if (!Array.isArray(raw)) return null;
  const types: readonly Node<T>["type"][] = ["ROOT", "GROUP", ...LEAF_TYPES[tree]];
  const byId = new Map<string, Node<T>>();
  for (const item of raw) {
    if (!isRecord(item)) return null;
    const { id, parent_id: parentId, name } = item;
    const type = types.find((other) => other === item.type);
    if (!isText(id) || byId.has(id) || typeof name !== "string" || !type || (parentId !== null && typeof parentId !== "string")) return null;
    const { key, unit, type: dataType, devices, priority, description } = isRecord(item.content) ? item.content : {};
    const textOf = (value: unknown) => (isText(value) ? value : "");
    byId.set(id, {
      id,
      updatedAt: textOf(item.updated_at),
      parentId,
      type,
      name,
      key: textOf(key),
      unit: textOf(unit),
      dataType: isChannelType(type) && isDataType(dataType) ? dataType : null,
      deviceIds: Array.isArray(devices) ? devices.filter(isText) : [],
      priority: isPriority(priority) ? priority : "normal",
      description: textOf(description),
    });
  }
  return [...byId.values()];
}

// Older databases may hold one key twice. A reading has no unit until both channels agree.
export function unitsByKey(channels: readonly Node[]): ReadonlyMap<string, string> {
  const units = new Map<string, string>();
  for (const channel of channels) {
    const key = channelKey(channel);
    const known = units.get(key);
    units.set(key, known === undefined || known === channel.unit ? channel.unit : "");
  }
  return units;
}

interface ArchivePlan {
  readonly moves: readonly { readonly id: string; readonly parentId: string }[];
  readonly archivedIds: readonly string[];
}

export function planArchive(nodes: readonly Node[], ids: readonly string[], includesContents: boolean): ArchivePlan {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const chosen = new Set(ids.filter((id) => byId.has(id) && byId.get(id)?.type !== "ROOT"));

  const ancestorsOf = (id: string): string[] => {
    const found: string[] = [];
    let parentId = byId.get(id)?.parentId;
    while (parentId && !found.includes(parentId)) {
      found.push(parentId);
      parentId = byId.get(parentId)?.parentId;
    }
    return found;
  };
  const contents = nodes.filter((node) => !chosen.has(node.id) && ancestorsOf(node.id).some((id) => chosen.has(id)));
  const archived = includesContents ? [...chosen, ...contents.map((node) => node.id)] : [...chosen];
  const moves = contents.flatMap(({ id, parentId }) => {
    const newParent = parentId && chosen.has(parentId) ? ancestorsOf(id).find((ancestor) => !chosen.has(ancestor)) : undefined;
    return newParent ? [{ id, parentId: newParent }] : [];
  });
  return {
    moves: includesContents ? [] : moves,
    archivedIds: archived.sort((a, b) => ancestorsOf(b).length - ancestorsOf(a).length),
  };
}
