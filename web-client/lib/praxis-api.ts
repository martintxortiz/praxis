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

export function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function praxisFetch(path: string, init?: RequestInit) {
  const origin = process.env.PRAXIS_API_URL || "http://127.0.0.1:8000";
  return fetch(new URL(path, origin), {
    ...init,
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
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

  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = asRecord(body)?.detail;
    const error =
      typeof detail === "string"
        ? detail
        : Array.isArray(detail) && asRecord(detail[0])?.msg
          ? String(asRecord(detail[0])!.msg)
          : `Request failed (${response.status})`;
    return { ok: false, error };
  }

  return { ok: true, data: body as T };
}

export function parseNodes<T extends string>(
  data: unknown,
  tree: TreeKind,
): FlatNodeRow<T>[] {
  if (!Array.isArray(data)) throw new Error(`Expected ${tree} nodes array`);

  const validTypes = TREE_VALID_TYPES[tree];
  const ids = new Set<string>();

  return data.map((raw) => {
    const row = asRecord(raw);
    if (!row) throw new Error(`Invalid ${tree} node`);
    const { id, parent_id, name, type, content } = row;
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

    const meta = asRecord(content);
    const key = typeof meta?.key === "string" && meta.key ? meta.key : undefined;
    const description =
      typeof meta?.description === "string" && meta.description ? meta.description : undefined;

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

type NodesForTree<K extends TreeKind> = K extends "Workspaces" ? WorkspaceNode[] : ChannelNode[];

const fetchTreeNodes = cache(async (tree: TreeKind): Promise<FlatNodeRow[] | null> => {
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
});

export function getNodes<K extends TreeKind>(tree: K): Promise<NodesForTree<K> | null> {
  return fetchTreeNodes(tree) as Promise<NodesForTree<K> | null>;
}

export async function getNodeContent(id: string): Promise<Record<string, unknown> | null> {
  await connection();
  const res = await apiRequest<unknown>(`/api/v1/nodes/${encodeURIComponent(id)}`);
  if (!res.ok) return null;
  const node = asRecord(res.data);
  return node ? (asRecord(node.content) ?? {}) : null;
}
