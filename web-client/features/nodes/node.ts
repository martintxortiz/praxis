import { isRecord, isText } from "../../lib/values.ts";

/** Everything the user organises in a tree is a node: workspaces, channels, devices, and the folders they are in. */

/** The types a node can have in each tree of the API, besides ROOT and GROUP. */
export const LEAF_TYPES = {
  Workspaces: ["SCHEMATIC", "GRID", "TABLE"],
  Channels: ["DATA", "COMMAND", "VIRTUAL"],
  Devices: ["DEVICE"],
} as const;

/** What the values of a channel can be, by the names that devices use. */
export const DATA_TYPES = ["float", "int", "bool", "str"] as const;
export type DataType = (typeof DATA_TYPES)[number];

/** Which command goes first when several wait for the same device. Critical ones do not wait at all. */
const PRIORITIES = ["normal", "high", "critical"] as const;
export type Priority = (typeof PRIORITIES)[number];

export type TreeName = keyof typeof LEAF_TYPES;
export type LeafType<T extends TreeName = TreeName> = (typeof LEAF_TYPES)[T][number];
/** The types a user can create. */
export type NodeType = LeafType | "GROUP";

export interface Node<T extends TreeName = TreeName> {
  readonly id: string;
  /** Null for the root only. */
  readonly parentId: string | null;
  readonly type: LeafType<T> | "GROUP" | "ROOT";
  readonly name: string;
  /** The name of a channel in telemetry and commands, or the ID that a device connects with. */
  readonly key: string;
  /** What a channel is measured in, such as "bar". */
  readonly unit: string;
  /** Set when a channel is created, and only changed by its device. Null for folders, workspaces and channels from before types existed. */
  readonly dataType: DataType | null;
  /** Whether a device registered this command. */
  readonly hasDevice: boolean;
  /** Only used for commands. */
  readonly priority: Priority;
  readonly description: string;
}

/** One node with everything stored in it, such as the parts of a schematic. */
export interface StoredNode {
  readonly id: string;
  readonly type: string;
  readonly isArchived: boolean;
  readonly content: Readonly<Record<string, unknown>>;
  /** ISO time of the last change. */
  readonly updatedAt: string;
}

type Leaf<T extends TreeName = TreeName> = Node<T> & { readonly type: LeafType<T> };

export const isTreeName = (name: unknown): name is TreeName => typeof name === "string" && Object.hasOwn(LEAF_TYPES, name);
export const isChannelType = (type: unknown): type is LeafType<"Channels"> => LEAF_TYPES.Channels.some((other) => other === type);
/** Only measured numbers have a unit. Commands are sent, not measured. */
export const hasUnit = (type: unknown, dataType: DataType) =>
  isChannelType(type) && type !== "COMMAND" && (dataType === "float" || dataType === "int");
export const isDataType = (type: unknown): type is DataType => DATA_TYPES.some((other) => other === type);
export const isPriority = (priority: unknown): priority is Priority => PRIORITIES.some((other) => other === priority);
export const isNodeType = (type: unknown): type is NodeType =>
  type === "GROUP" ||
  Object.values(LEAF_TYPES)
    .flat()
    .some((other) => other === type);
export const isLeaf = <T extends TreeName>(node: Node<T>): node is Leaf<T> => node.type !== "ROOT" && node.type !== "GROUP";

/** What identifies a channel: its key, or its id for channels that were made without one. */
export const channelKey = (channel: Pick<Node, "id" | "key">) => channel.key || channel.id;

/** Whether the user can send this command. One without a device counts too: the API refuses it and says why. */
export const canSend = (node: Node): node is Node & { readonly dataType: DataType } => node.type === "COMMAND" && node.dataType !== null;
/** Whether a control on a schematic can send it, which are all on/off. */
export const isSwitch = (node: Node) => canSend(node) && node.dataType === "bool";

/**
 * The channel that measures what a command changes, such as `lamp_on_state` for `lamp_on_cmd`.
 * ponytail: found by its name. Let devices announce it if they need other names.
 */
export const readbackKey = (nodes: readonly Node[], command: Pick<Node, "key">) =>
  nodes.find((node) => node.type === "DATA" && command.key.endsWith("_cmd") && node.key === command.key.replace(/_cmd$/, "_state"))?.key;

/** Turns any text into a valid channel key. */
export const toChannelKey = (text: string) => text.replace(/\s+/g, "_").replace(/[^A-Za-z0-9_]/g, "");
export const isChannelKey = (key: unknown): key is string => typeof key === "string" && /^[A-Za-z0-9_]+$/.test(key);

/** Reads the nodes of one tree as sent by the API. Null when anything about them is not as expected. */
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
      parentId,
      type,
      name,
      key: textOf(key),
      unit: textOf(unit),
      dataType: isChannelType(type) && isDataType(dataType) ? dataType : null,
      hasDevice: Array.isArray(devices) && devices.length > 0,
      priority: isPriority(priority) ? priority : "normal",
      description: textOf(description),
    });
  }
  return [...byId.values()];
}

interface ArchivePlan {
  /** Contents of archived folders that move up to the closest folder that stays. */
  readonly moves: readonly { readonly id: string; readonly parentId: string }[];
  /** Contents come before the folder they are in. */
  readonly archivedIds: readonly string[];
}

/** Works out how to archive these nodes: together with everything inside them, or only the nodes themselves. */
export function planArchive(nodes: readonly Node[], ids: readonly string[], includesContents: boolean): ArchivePlan {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const chosen = new Set(ids.filter((id) => byId.has(id) && byId.get(id)?.type !== "ROOT"));

  const ancestorsOf = (id: string): string[] => {
    const found: string[] = [];
    let parentId = byId.get(id)?.parentId;
    // Two people moving folders into each other at the same time could leave a loop.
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
