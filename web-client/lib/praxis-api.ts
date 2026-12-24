import { unstable_rethrow } from "next/navigation";
import { connection } from "next/server";
import { cache } from "react";
import {
  TREE_VALID_TYPES,
  type ChannelNode,
  type FlatNodeRow,
  type TreeKind,
  type WorkspaceNode,
} from "./nodes";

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

export async function apiRequest<T = unknown>(
  path: string,
  init?: RequestInit,
): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  let response: Response;
  try {
    response = await praxisFetch(path, init);
  } catch {
    return { ok: false, error: "Couldn’t reach the Praxis API." };
  }

  if (!response.ok) {
    return { ok: false, error: await readApiError(response) };
  }

  const data = (await response.json().catch(() => null)) as T;
  return { ok: true, data };
}

export function parseNodes<T extends string>(
  data: unknown,
  tree: TreeKind,
): FlatNodeRow<T>[] {
  if (!Array.isArray(data)) {
    throw new Error(`Expected ${tree} nodes array`);
  }

  const validTypes = TREE_VALID_TYPES[tree];
  const ids = new Set<string>();

  return data.map((row) => {
    if (!row || typeof row !== "object") {
      throw new Error(`Invalid ${tree} node`);
    }
    const { id, parent_id, name, type, content } = row as Record<string, unknown>;
    if (
      typeof id !== "string" ||
      ids.has(id) ||
      typeof name !== "string" ||
      typeof type !== "string" ||
      !validTypes.has(type) ||
      (parent_id !== null && typeof parent_id !== "string")
    ) {
      throw new Error(`Invalid ${tree} node`);
    }
    const contentObj =
      content && typeof content === "object" && !Array.isArray(content)
        ? (content as Record<string, unknown>)
        : null;
    const key =
      typeof contentObj?.key === "string" && contentObj.key.length > 0
        ? contentObj.key
        : undefined;
    const description =
      typeof contentObj?.description === "string" &&
      contentObj.description.length > 0
        ? contentObj.description
        : undefined;

    ids.add(id);
    return {
      id,
      parent_id,
      name,
      ...(key && { key }),
      ...(description && { description }),
      type: type as FlatNodeRow<T>["type"],
    };
  });
}

type NodesForTree<K extends TreeKind> = K extends "Workspaces"
  ? WorkspaceNode[]
  : ChannelNode[];

const fetchTreeNodes = cache(
  async (tree: TreeKind): Promise<FlatNodeRow[] | null> => {
    await connection();
    try {
      const response = await praxisFetch(`/api/v1/nodes?tree=${tree}`);
      if (!response.ok) throw new Error(`${tree} returned ${response.status}`);
      return parseNodes(await response.json(), tree);
    } catch (error) {
      unstable_rethrow(error);
      console.error(`[${tree.toLowerCase()}] Failed to load:`, error);
      return null;
    }
  },
);

export function getNodes<K extends TreeKind>(
  tree: K,
): Promise<NodesForTree<K> | null> {
  return fetchTreeNodes(tree) as Promise<NodesForTree<K> | null>;
}
