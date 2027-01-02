import { failure, success, type Result } from "@/lib/result";
import { isText } from "@/lib/values";
import { fetchNode, fetchNodes, patchNodes, postNode } from "./api";
import { hasUnit, isChannelKey, isChannelType, isDataType, planArchive, type DataType, type Node, type NodeType, type Priority, type TreeName } from "./node";
import { refreshNodes } from "./nodes";

interface NodeForm {
  readonly name: string;
  readonly parentId: string;
  readonly description: string;
  readonly unit: string;
  readonly dataType: DataType;
  readonly priority: Priority;
}

const trimmed = (form: NodeForm): NodeForm => ({ ...form, name: form.name.trim(), description: form.description.trim(), unit: form.unit.trim() });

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
  const result = await postNode({ type, name: isChannelType(type) ? key : name, parent_id: parentId, content });
  if (!result.ok) return result;
  await refreshNodes();
  return success(result.value.id);
}

export async function updateNode(edited: Node, input: NodeForm): Promise<Result> {
  const { id, updatedAt } = edited;
  if (!updatedAt) return failure("Reload the page before editing this item.");
  const { name, parentId, description, unit, dataType, priority } = trimmed(input);
  const node = await fetchNode(id);
  if (!node.ok) return node;
  const { content, type } = node.value;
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
    // Keep the version the user saw when the dialog opened.
    expected_updated_at: updatedAt,
  };
  return changeNodes([{ id, ...changes }]);
}

export const moveNodes = (ids: readonly string[], parentId: string) => changeNodes(ids.map((id) => ({ id, parent_id: parentId })));

export async function archiveNodes(tree: TreeName, ids: readonly string[], includesContents: boolean): Promise<Result<readonly string[]>> {
  const nodes = await fetchNodes(tree);
  if (!nodes.ok) return nodes;
  const { moves, archivedIds } = planArchive(nodes.value, ids, includesContents);
  const changes = [
    ...moves.map(({ id, parentId }) => ({ id, parent_id: parentId })),
    ...archivedIds.map((id) => ({ id, archived: true })),
  ];
  if (changes.length === 0) return success(archivedIds);
  const result = await changeNodes(changes);
  return result.ok ? success(archivedIds) : result;
}

const MAX_CHANGES = 10_000;

export async function changeNodes(changes: Parameters<typeof patchNodes>[0]): Promise<Result> {
  if (changes.length === 0) return success(undefined);
  let last: Result = success(undefined);
  let touched = false;
  for (let start = 0; start < changes.length; start += MAX_CHANGES) {
    const result = await patchNodes(changes.slice(start, start + MAX_CHANGES));
    touched ||= result.ok || result.status !== undefined;
    if (!result.ok) {
      last = result;
      break;
    }
  }
  if (touched) await refreshNodes();
  return last;
}
