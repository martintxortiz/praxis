"use server";

import { revalidatePath } from "next/cache";
import {
  ALL_CREATABLE_TYPES,
  CHANNEL_LEAF_TYPES,
  isValidChannelKey,
  type AnyCreatableNodeType,
  type TreeKind,
} from "./nodes";
import { apiRequest, asRecord, parseNodes } from "./praxis-api";
import {
  parseSchematicConnections,
  parseSchematicWidgets,
  type SchematicConnection,
  type SchematicWidget,
} from "./schematic";
import { planArchiveNodes } from "./tree";

export type ActionResult<T = void> =
  | (T extends void ? { ok: true } : { ok: true } & T)
  | { ok: false; error: string };

type NodePatch = {
  name?: string;
  parent_id?: string;
  content?: Record<string, unknown>;
  archived?: boolean;
};

function jsonInit(method: "POST" | "PATCH", body: unknown): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

function patchNode(id: string, body: NodePatch) {
  return apiRequest(`/api/v1/nodes/${encodeURIComponent(id)}`, jsonInit("PATCH", body));
}

async function patchMany(ops: readonly { id: string; body: NodePatch }[]): Promise<ActionResult> {
  let mutated = false;
  for (const { id, body } of ops) {
    const res = await patchNode(id, body);
    if (!res.ok) {
      if (mutated) revalidatePath("/dashboard", "layout");
      return res;
    }
    mutated = true;
  }
  if (mutated) revalidatePath("/dashboard", "layout");
  return { ok: true };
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

  if (!ALL_CREATABLE_TYPES.has(input.type)) return { ok: false, error: "Invalid node type." };
  if (isChannelLeaf) {
    if (!key) return { ok: false, error: "Key is required." };
    if (!isValidChannelKey(key)) {
      return { ok: false, error: "Key can only contain letters, numbers, and underscores." };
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

  const id = asRecord(res.data)?.id;
  if (typeof id !== "string" || !id) {
    return { ok: false, error: "Unexpected response from the Praxis API." };
  }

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

  const existing = await apiRequest<unknown>(`/api/v1/nodes/${encodeURIComponent(input.id)}`);
  if (!existing.ok) return existing;

  const content = { ...asRecord(asRecord(existing.data)?.content) };
  if (description) content.description = description;
  else delete content.description;

  return patchMany([{ id: input.id, body: { name, parent_id: input.parent_id, content } }]);
}

export async function moveNodes(input: {
  ids: string[];
  parent_id: string;
}): Promise<ActionResult> {
  const ids = input.ids.filter((id) => typeof id === "string" && id.length > 0);
  if (ids.length === 0 || !input.parent_id) {
    return { ok: false, error: "Invalid move request." };
  }
  if (ids.includes(input.parent_id)) {
    return { ok: false, error: "A folder cannot be moved into itself." };
  }
  return patchMany(ids.map((id) => ({ id, body: { parent_id: input.parent_id } })));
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

  const res = await patchMany([
    ...plan.reparent.map(({ id, parent_id }) => ({ id, body: { parent_id } })),
    ...plan.archive.map((id) => ({ id, body: { archived: true } })),
  ]);
  return res.ok ? { ok: true, archivedIds: plan.archive } : res;
}

export async function updateSchematicComponents(input: {
  id: string;
  components: SchematicWidget[];
  connections?: SchematicConnection[];
}): Promise<ActionResult> {
  if (typeof input.id !== "string" || !input.id) {
    return { ok: false, error: "Node ID is required." };
  }
  if (!Array.isArray(input.components)) {
    return { ok: false, error: "Invalid schematic components." };
  }
  const components = parseSchematicWidgets(input.components);
  if (components.length !== input.components.length) {
    return { ok: false, error: "Invalid schematic components." };
  }

  let connections: SchematicConnection[] | undefined;
  if (input.connections !== undefined) {
    if (!Array.isArray(input.connections)) {
      return { ok: false, error: "Invalid schematic connections." };
    }
    connections = parseSchematicConnections(input.connections, components);
    if (connections.length !== input.connections.length) {
      return { ok: false, error: "Invalid schematic connections." };
    }
  }

  const existing = await apiRequest<unknown>(`/api/v1/nodes/${encodeURIComponent(input.id)}`);
  if (!existing.ok) return existing;

  const node = asRecord(existing.data);
  if (!node || node.type !== "SCHEMATIC" || node.archived === true) {
    return { ok: false, error: "Schematic not found." };
  }

  const content = {
    ...asRecord(node.content),
    components,
    ...(connections !== undefined ? { connections } : {}),
  };
  const res = await patchNode(input.id, { content });
  return res.ok ? { ok: true } : res;
}
