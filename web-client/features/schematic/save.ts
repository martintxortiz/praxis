"use server";

import { fetchNode, patchNode } from "@/features/nodes/api";
import { failure, success, type Result } from "@/lib/result";
import { isRecord, isText } from "@/lib/values";
import type { SaveVersion } from "./editing/editor";
import { readDocument, saveDocument, type SavedSchematic } from "./model/document";

/** Stores the parts of a schematic or grid, unless someone else did since it was opened. Returns the time it was stored. */
export async function saveWorkspace(id: string, input: SavedSchematic, version: SaveVersion): Promise<Result<string>> {
  if (!isText(id) || !isRecord(input) || !isRecord(version) || !isText(version.editor)) return failure("Invalid request.");
  const { document, skipped } = readDocument(input);
  if (skipped > 0) return failure("The workspace has parts that are not valid.");

  // The API replaces the content as a whole, so the rest of it (such as the description) has to be sent back.
  const node = await fetchNode(id);
  if (!node.ok) return node;
  if (!["SCHEMATIC", "GRID"].includes(node.value.type) || node.value.isArchived) return failure("Workspace not found.");
  const { content, updatedAt } = node.value;
  if (content.saveId !== version.openedSaveId && !(isText(content.saveId) && content.saveId.startsWith(version.editor))) {
    return failure("Someone else changed this workspace. Copy the parts you changed, reload the page and paste them.");
  }
  const saveId = `${version.editor} ${crypto.randomUUID()}`;
  const saved = await patchNode(id, { content: { ...content, ...saveDocument(document), saveId }, expected_updated_at: updatedAt || undefined });
  return saved.ok ? success(saved.value.updatedAt) : saved;
}
