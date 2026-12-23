"use server";

import { revalidatePath } from "next/cache";
import { NODE_TYPES, type CreatableNodeType } from "./dashboard-data";
import { praxisFetch, readApiError } from "./praxis-api";

export type CreateWorkspaceNodeInput = {
  name: string;
  type: CreatableNodeType;
  parent_id: string;
  description?: string;
};

export type CreateWorkspaceNodeResult =
  | { ok: true; id: string }
  | { ok: false; error: string };

export async function createWorkspaceNode(
  input: CreateWorkspaceNodeInput,
): Promise<CreateWorkspaceNodeResult> {
  const name = input.name.trim();
  const description = input.description?.trim();

  if (!name) return { ok: false, error: "Name is required." };
  if (!NODE_TYPES.some((t) => t.value === input.type)) {
    return { ok: false, error: "Invalid node type." };
  }
  if (!input.parent_id) return { ok: false, error: "Parent is required." };

  let response: Response;
  try {
    response = await praxisFetch("/api/v1/nodes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name,
        type: input.type,
        parent_id: input.parent_id,
        content: description ? { description } : {},
      }),
    });
  } catch {
    return { ok: false, error: "Couldn’t reach the Praxis API." };
  }

  if (!response.ok) {
    return { ok: false, error: await readApiError(response) };
  }

  const created: unknown = await response.json().catch(() => null);
  const id =
    created &&
    typeof created === "object" &&
    "id" in created &&
    typeof created.id === "string" &&
    created.id.length > 0
      ? created.id
      : null;

  if (!id) {
    return { ok: false, error: "Unexpected response from the Praxis API." };
  }

  revalidatePath("/dashboard", "layout");
  return { ok: true, id };
}
