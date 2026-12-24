"use server";

import { revalidatePath } from "next/cache";
import {
  ALL_CREATABLE_TYPES,
  CHANNEL_LEAF_TYPES,
  isValidChannelKey,
  type AnyCreatableNodeType,
  type TreeKind,
} from "./nodes";
import { apiRequest, parseNodes } from "./praxis-api";
import { planArchiveNodes } from "./tree";

export type ActionResult<T = void> =
  | (T extends void ? { ok: true } : { ok: true } & T)
  | { ok: false; error: string };

function jsonInit(method: "POST" | "PATCH", body: unknown): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

function patchNode(
  id: string,
  body: {
    name?: string;
    parent_id?: string;
    content?: Record<string, unknown>;
    archived?: boolean;
  },
) {
  return apiRequest(`/api/v1/nodes/${encodeURIComponent(id)}`, jsonInit("PATCH", body));
}

export async function createNode(input: {
  name: string;
  key?: string;
  type: AnyCreatableNodeType;
  parent_id: string;
  description?: string;
}): Promise<ActionResult<{ id: string }>> {
  const key = input.key?.trim();
  const isChannelLeaf = CHANNEL_LEAF_TYPES.has(input.type);
  const name = input.name.trim();
  const description = input.description?.trim();

  if (!ALL_CREATABLE_TYPES.has(input.type)) {
    return { ok: false, error: "Invalid node type." };
  }
  if (isChannelLeaf) {
    if (!key) return { ok: false, error: "Key is required." };
    if (!isValidChannelKey(key)) {
      return {
        ok: false,
        error: "Key can only contain letters, numbers, and underscores.",
      };
    }
  }
  if (!name) return { ok: false, error: "Name is required." };
  if (!input.parent_id) return { ok: false, error: "Parent is required." };

  const content: Record<string, string> = {};
  if (isChannelLeaf && key) content.key = key;
  if (description) content.description = description;

  const res = await apiRequest<unknown>(
    "/api/v1/nodes",
    jsonInit("POST", { name, type: input.type, parent_id: input.parent_id, content }),
  );
  if (!res.ok) return res;

  const id =
    res.data &&
    typeof res.data === "object" &&
    "id" in res.data &&
    typeof res.data.id === "string" &&
    res.data.id.length > 0
      ? res.data.id
      : null;

  if (!id) return { ok: false, error: "Unexpected response from the Praxis API." };

  revalidatePath("/dashboard", "layout");
  return { ok: true, id };
}

export async function updateNode(input: {
  id: string;
  name: string;
  parent_id: string;
  description?: string;
}): Promise<ActionResult> {
  const name = input.name.trim();
  const description = input.description?.trim();

  if (!input.id) return { ok: false, error: "Node ID is required." };
  if (!name) return { ok: false, error: "Name is required." };
  if (!input.parent_id) return { ok: false, error: "Parent is required." };
  if (input.parent_id === input.id) {
    return { ok: false, error: "A folder cannot be moved into itself." };
  }

  const existing = await apiRequest<unknown>(
    `/api/v1/nodes/${encodeURIComponent(input.id)}`,
  );
  if (!existing.ok) return existing;

  const existingContent =
    existing.data &&
    typeof existing.data === "object" &&
    "content" in existing.data &&
    existing.data.content &&
    typeof existing.data.content === "object" &&
    !Array.isArray(existing.data.content)
      ? (existing.data.content as Record<string, unknown>)
      : {};

  const nextContent: Record<string, unknown> = { ...existingContent };
  if (description) nextContent.description = description;
  else delete nextContent.description;

  const res = await patchNode(input.id, {
    name,
    parent_id: input.parent_id,
    content: nextContent,
  });
  if (!res.ok) return res;

  revalidatePath("/dashboard", "layout");
  return { ok: true };
}

export async function moveNodes(input: {
  ids: string[];
  parent_id: string;
}): Promise<ActionResult> {
  const ids = input.ids.filter((id) => typeof id === "string" && id.length > 0);
  if (ids.length === 0 || !input.parent_id) {
    return { ok: false, error: "Invalid move request." };
  }

  let mutated = false;
  for (const id of ids) {
    if (id === input.parent_id) {
      return { ok: false, error: "A folder cannot be moved into itself." };
    }
    const res = await patchNode(id, { parent_id: input.parent_id });
    if (!res.ok) {
      if (mutated) revalidatePath("/dashboard", "layout");
      return res;
    }
    mutated = true;
  }

  revalidatePath("/dashboard", "layout");
  return { ok: true };
}

export async function archiveNodes(input: {
  ids: string[];
  recursive: boolean;
  tree: TreeKind;
}): Promise<ActionResult<{ archivedIds: string[] }>> {
  const ids = input.ids.filter((id) => typeof id === "string" && id.length > 0);
  if (ids.length === 0) return { ok: false, error: "No items selected." };

  const list = await apiRequest<unknown>(`/api/v1/nodes?tree=${input.tree}`);
  if (!list.ok) return list;

  let rows;
  try {
    rows = parseNodes(list.data, input.tree);
  } catch {
    return { ok: false, error: "Unexpected response from the Praxis API." };
  }

  const plan = planArchiveNodes(rows, ids, input.recursive);
  if (plan.archive.length === 0) {
    revalidatePath("/dashboard", "layout");
    return { ok: true, archivedIds: [] };
  }

  let mutated = false;
  for (const { id, parent_id } of plan.reparent) {
    const res = await patchNode(id, { parent_id });
    if (!res.ok) {
      if (mutated) revalidatePath("/dashboard", "layout");
      return res;
    }
    mutated = true;
  }

  for (const id of plan.archive) {
    const res = await patchNode(id, { archived: true });
    if (!res.ok) {
      if (mutated) revalidatePath("/dashboard", "layout");
      return res;
    }
    mutated = true;
  }

  revalidatePath("/dashboard", "layout");
  return { ok: true, archivedIds: plan.archive };
}
