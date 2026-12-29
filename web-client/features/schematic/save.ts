import { showToast } from "@/components/ui/toast";
import { fetchNode, patchNode } from "@/features/nodes/api";
import type { StoredNode } from "@/features/nodes/node";
import { failure, success, type Result } from "@/lib/result";
import { isText, randomId } from "@/lib/values";
import { SchematicEditor, type EditedType, type SaveVersion } from "./editing/editor";
import { readDocument, type SavedSchematic } from "./model/document";

async function saveWorkspace(id: string, input: SavedSchematic, version: SaveVersion): Promise<Result<string>> {
  if (readDocument({ ...input }).skipped > 0) return failure("The workspace has parts that are not valid.");

  const node = await fetchNode(id);
  if (!node.ok) return node;
  if (!["SCHEMATIC", "GRID"].includes(node.value.type) || node.value.isArchived) return failure("Workspace not found.");
  const { content, updatedAt } = node.value;
  if (content.saveId !== version.openedSaveId && !(isText(content.saveId) && content.saveId.startsWith(version.editor))) {
    return failure("Someone else changed this workspace. Copy the parts you changed, reload the page and paste them.");
  }
  const saveId = `${version.editor} ${randomId()}`;
  const saved = await patchNode(id, { content: { ...content, ...input, saveId }, expected_updated_at: updatedAt || undefined });
  return saved.ok ? success(saved.value.updatedAt) : saved;
}

export function createWorkspaceEditor(node: StoredNode, type: EditedType = "schematic"): SchematicEditor {
  return new SchematicEditor(node, (content, version) => saveWorkspace(node.id, content, version), showToast, type);
}
