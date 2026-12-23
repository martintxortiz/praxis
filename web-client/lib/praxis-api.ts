import { unstable_rethrow } from "next/navigation";
import { connection } from "next/server";
import { cache } from "react";
import {
  NODE_TYPES,
  type WorkspaceNode,
  type WorkspaceNodeType,
} from "./dashboard-data";

const VALID_NODE_TYPES = new Set<string>([
  "ROOT",
  ...NODE_TYPES.map((t) => t.value),
]);

function getApiOrigin() {
  return process.env.PRAXIS_API_URL || "http://127.0.0.1:8000";
}

export function praxisFetch(path: string, init?: RequestInit) {
  return fetch(new URL(path, getApiOrigin()), {
    ...init,
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
}

export async function readApiError(response: Response): Promise<string> {
  const body = await response.json().catch(() => null);
  if (typeof body?.detail === "string") return body.detail;
  if (body?.detail?.[0]?.msg) return String(body.detail[0].msg);
  return `Request failed (${response.status})`;
}

export function parseWorkspaceNodes(data: unknown): WorkspaceNode[] {
  if (!Array.isArray(data)) {
    throw new Error("Expected workspace nodes array");
  }

  const ids = new Set<string>();
  return data.map((row) => {
    if (!row || typeof row !== "object") {
      throw new Error("Invalid workspace node");
    }
    const { id, parent_id, name, type } = row as Record<string, unknown>;
    if (
      typeof id !== "string" ||
      ids.has(id) ||
      typeof name !== "string" ||
      typeof type !== "string" ||
      !VALID_NODE_TYPES.has(type) ||
      (parent_id !== null && typeof parent_id !== "string")
    ) {
      throw new Error("Invalid workspace node");
    }
    ids.add(id);
    return {
      id,
      parent_id,
      name,
      type: type as WorkspaceNodeType,
    };
  });
}

export const getWorkspaceNodes = cache(
  async (): Promise<WorkspaceNode[] | null> => {
    await connection();
    try {
      const response = await praxisFetch("/api/v1/nodes?tree=Workspaces");
      if (!response.ok) {
        throw new Error(`Workspaces returned ${response.status}`);
      }
      return parseWorkspaceNodes(await response.json());
    } catch (error) {
      unstable_rethrow(error);
      console.error("[workspaces] Failed to load:", error);
      return null;
    }
  },
);
