"use server";

import { fetchNode, patchNode } from "@/features/nodes/api";
import { failure, success, type Result } from "@/lib/result";
import { isRecord, isText } from "@/lib/values";
import { readDocument, saveDocument, type SavedSchematic } from "./model/document";

/** Stores the parts of a schematic. Returns the time it was stored. */
export async function saveSchematic(id: string, input: SavedSchematic): Promise<Result<string>> {
  if (!isText(id) || !isRecord(input)) return failure("Invalid request.");
  const { document, skipped } = readDocument(input);
  if (skipped > 0) return failure("The schematic has parts that are not valid.");

  // The API replaces the content as a whole, so the rest of it (such as the description) has to be sent back.
  const node = await fetchNode(id);
  if (!node.ok) return node;
  if (node.value.type !== "SCHEMATIC" || node.value.isArchived) return failure("Schematic not found.");
  const saved = await patchNode(id, { content: { ...node.value.content, ...saveDocument(document) } });
  return saved.ok ? success(saved.value.updatedAt) : saved;
}
