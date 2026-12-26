"use server";

import { revalidatePath } from "next/cache";
import { failure, success, type Result } from "@/lib/result";
import { isRecord, isText } from "@/lib/values";
import { fetchNode, fetchNodes, patchNode, postNode, type NodeChanges } from "./api";
import {
  hasUnit,
  isChannelKey,
  isChannelType,
  isDataType,
  isNodeType,
  isPriority,
  isTreeName,
  planArchive,
  type DataType,
  type NodeType,
  type Priority,
  type TreeName,
} from "./node";

/** Changes to the trees. The browser calls these over the network, so their input is checked like any other request. */

interface NodeForm {
  readonly name: string;
  readonly parentId: string;
  readonly description: string;
  /** Only used for channels that have one, see `hasUnit`. */
  readonly unit: string;
  /** Only used for channels that do not have one yet, because it cannot be changed. */
  readonly dataType: DataType;
  /** Only used for commands. */
  readonly priority: Priority;
}

const INVALID = failure("Invalid request.");

function readForm(input: unknown): Result<NodeForm> {
  if (!isRecord(input) || typeof input.name !== "string" || typeof input.description !== "string" || typeof input.unit !== "string") return INVALID;
  if (!isDataType(input.dataType) || !isPriority(input.priority)) return INVALID;
  const name = input.name.trim();
  if (!name) return failure("Name is required.");
  if (!isText(input.parentId)) return failure("Parent is required.");
  const { parentId, dataType, priority } = input;
  return success({ name, parentId, description: input.description.trim(), unit: input.unit.trim(), dataType, priority });
}

/** Returns the id of the new node. */
export async function createNode(input: NodeForm & { readonly type: NodeType; readonly key: string }): Promise<Result<string>> {
  const form = readForm(input);
  if (!form.ok) return form;
  const { type, key } = input;
  if (!isNodeType(type)) return INVALID;
  if (isChannelType(type) && !isChannelKey(key)) return failure("Name can only contain letters, numbers, and underscores.");

  const { name, parentId, description, unit, dataType, priority } = form.value;
  const content = {
    type: isChannelType(type) ? dataType : undefined,
    key: isChannelType(type) ? key : undefined,
    unit: hasUnit(type, dataType) && unit ? unit : undefined,
    priority: type === "COMMAND" ? priority : undefined,
    description: description || undefined,
  };
  // A channel has the same name everywhere, which is the one it is sent with.
  const result = await postNode({ type, name: isChannelType(type) ? key : name, parent_id: parentId, content });
  if (!result.ok) return result;
  refreshTrees();
  return success(result.value.id);
}

export async function updateNode(id: string, input: NodeForm): Promise<Result> {
  const form = readForm(input);
  if (!form.ok) return form;
  if (!isText(id)) return INVALID;
  const { name, parentId, description, unit, dataType, priority } = form.value;
  const node = await fetchNode(id);
  if (!node.ok) return node;
  // The API replaces the content as a whole: send everything back, and only when needed, so an open schematic is not overwritten.
  const { content, type } = node.value;
  // The dialog hides the unit of channels without numbers, so one that a device gave them is left as it is.
  const hasNewUnit = hasUnit(type, isDataType(content.type) ? content.type : dataType) && unit !== (content.unit ?? "");
  const isMissingType = isChannelType(type) && !isDataType(content.type);
  const hasNewPriority = type === "COMMAND" && priority !== (content.priority ?? "normal");
  const hasNewContent = hasNewUnit || isMissingType || hasNewPriority || description !== (content.description ?? "");
  const newContent = {
    ...content,
    ...(isMissingType && { type: dataType }),
    ...(hasNewUnit && { unit: unit || undefined }),
    ...(hasNewPriority && { priority }),
    description: description || undefined,
  };
  const changes = {
    name: isChannelType(type) && isText(content.key) ? content.key : name,
    parent_id: parentId,
    content: hasNewContent ? newContent : undefined,
  };
  return patchNodes([[id, changes]]);
}

export async function moveNodes(ids: readonly string[], parentId: string): Promise<Result> {
  if (!areIds(ids) || !isText(parentId)) return INVALID;
  return patchNodes(ids.map((id) => [id, { parent_id: parentId }]));
}

/** Archives nodes with everything inside them, or moves what is inside up a level first. Returns the archived ids. */
export async function archiveNodes(tree: TreeName, ids: readonly string[], includesContents: boolean): Promise<Result<readonly string[]>> {
  if (!isTreeName(tree) || !areIds(ids)) return INVALID;
  const nodes = await fetchNodes(tree);
  if (!nodes.ok) return nodes;
  const { moves, archivedIds } = planArchive(nodes.value, ids, includesContents === true);
  const result = await patchNodes([
    ...moves.map(({ id, parentId }): Patch => [id, { parent_id: parentId }]),
    ...archivedIds.map((id): Patch => [id, { archived: true }]),
  ]);
  return result.ok ? success(archivedIds) : result;
}

const areIds = (ids: unknown): ids is readonly string[] => Array.isArray(ids) && ids.length > 0 && ids.every(isText);

type Patch = readonly [id: string, changes: NodeChanges];

/** Applies changes one by one and stops at the first that fails. The API cannot change several nodes at once. */
async function patchNodes(patches: readonly Patch[]): Promise<Result> {
  try {
    for (const [id, changes] of patches) {
      const result = await patchNode(id, changes);
      if (!result.ok) return result;
    }
    return success(undefined);
  } finally {
    refreshTrees(); // Also after a failure, because some changes may have been made.
  }
}

const refreshTrees = () => revalidatePath("/dashboard", "layout");
