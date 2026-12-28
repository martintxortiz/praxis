import { failure, success, type Result } from "@/lib/result";
import { isText } from "@/lib/values";
import { fetchNode, fetchNodes, patchNodes, postNode } from "./api";
import { hasUnit, isChannelKey, isChannelType, isDataType, planArchive, type DataType, type NodeType, type Priority, type TreeName } from "./node";
import { refreshNodes } from "./refresh";

/** Changes to the trees. */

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

const trimmed = (form: NodeForm): NodeForm => ({ ...form, name: form.name.trim(), description: form.description.trim(), unit: form.unit.trim() });

/** Returns the id of the new node. */
export async function createNode(input: NodeForm & { readonly type: NodeType; readonly key: string }): Promise<Result<string>> {
  const { type, key } = input;
  if (isChannelType(type) && !isChannelKey(key)) return failure("Name can only contain letters, numbers, and underscores.");

  const { name, parentId, description, unit, dataType, priority } = trimmed(input);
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
  await refreshNodes();
  return success(result.value.id);
}

export async function updateNode(id: string, input: NodeForm): Promise<Result> {
  const { name, parentId, description, unit, dataType, priority } = trimmed(input);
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
    expected_updated_at: node.value.updatedAt || undefined,
  };
  return changeNodes([{ id, ...changes }]);
}

export const moveNodes = (ids: readonly string[], parentId: string) => changeNodes(ids.map((id) => ({ id, parent_id: parentId })));

/** Archives nodes with everything inside them, or moves what is inside up a level first. Returns the archived ids. */
export async function archiveNodes(tree: TreeName, ids: readonly string[], includesContents: boolean): Promise<Result<readonly string[]>> {
  const nodes = await fetchNodes(tree);
  if (!nodes.ok) return nodes;
  const { moves, archivedIds } = planArchive(nodes.value, ids, includesContents);
  const result = await changeNodes([
    ...moves.map(({ id, parentId }) => ({ id, parent_id: parentId })),
    ...archivedIds.map((id) => ({ id, archived: true })),
  ]);
  return result.ok ? success(archivedIds) : result;
}

async function changeNodes(changes: Parameters<typeof patchNodes>[0]): Promise<Result> {
  const result = await patchNodes(changes);
  // Also after a refusal, because that may come from a tree that is out of date. Without an answer there is nothing newer to show,
  // and the tree would be replaced by an error.
  if (result.ok || result.status !== undefined) await refreshNodes();
  return result.ok ? success(undefined) : result;
}
