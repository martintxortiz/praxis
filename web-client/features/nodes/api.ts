import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { cache } from "react";
import { LOGIN, SESSION_COOKIE } from "@/features/auth/session";
import { errorMessage, failure, success, type Result } from "@/lib/result";
import { isRecord, isText } from "@/lib/values";
import { readNodes, type Node, type StoredNode, type TreeName } from "./node";

/** Requests for the trees. The browser never makes these itself: it calls the server actions, which check the input. */

const TIMEOUT_MS = 10_000;

export async function request(path: string, method: "GET" | "POST" | "PATCH" = "GET", body?: unknown): Promise<Result<unknown>> {
  const session = (await cookies()).get(SESSION_COOKIE)?.value ?? "";
  let response: Response;
  try {
    response = await fetch(new URL(`/api/v1${path}`, process.env.PRAXIS_API_URL || "http://127.0.0.1:8000"), {
      method,
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "Content-Type": "application/json", Cookie: `${SESSION_COOKIE}=${session}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    return failure("Couldn’t reach the Praxis API.");
  }
  if (response.status === 401) redirect(LOGIN); // The session ended.
  const data: unknown = await response.json().catch(() => null);
  return response.ok ? success(data) : failure(errorMessage(data) ?? `Request failed (${response.status})`, response.status);
}

function readStoredNode(result: Result<unknown>): Result<StoredNode> {
  if (!result.ok) return result;
  const node = result.value;
  if (!isRecord(node) || !isText(node.id) || !isText(node.type)) return failure("Unexpected response from the Praxis API.");
  return success({
    id: node.id,
    type: node.type,
    isArchived: node.archived === true,
    content: isRecord(node.content) ? node.content : {},
    updatedAt: isText(node.updated_at) ? node.updated_at : "",
  });
}

export interface NodeChanges {
  readonly name?: string;
  readonly parent_id?: string;
  readonly content?: object;
  readonly archived?: boolean;
  /** The `updatedAt` of the version that the changes are based on. The API refuses them when it is not the newest anymore. */
  readonly expected_updated_at?: string;
}

export const fetchNode = async (id: string) => readStoredNode(await request(`/nodes/${encodeURIComponent(id)}`));
export const patchNode = async (id: string, changes: NodeChanges) =>
  readStoredNode(await request(`/nodes/${encodeURIComponent(id)}`, "PATCH", changes));
/** Changes several nodes in this order. The API makes all of the changes, or none. */
export const patchNodes = (changes: readonly (NodeChanges & { readonly id: string })[]) => request("/nodes", "PATCH", changes);
export const postNode = async (node: NodeChanges & { readonly type: string }) => readStoredNode(await request("/nodes", "POST", node));

export async function fetchNodes<T extends TreeName>(tree: T): Promise<Result<Node<T>[]>> {
  const result = await request(`/nodes?tree=${tree}`);
  if (!result.ok) return result;
  const nodes = readNodes(result.value, tree);
  return nodes ? success(nodes) : failure("Unexpected response from the Praxis API.");
}

/** The nodes of a tree for rendering a page, or null when they cannot be loaded. Fetched once per request. */
export const getNodes = cache(async <T extends TreeName>(tree: T): Promise<readonly Node<T>[] | null> => {
  await connection(); // Always fetch when the page is requested, never while building.
  const result = await fetchNodes(tree);
  if (!result.ok) console.error(`Failed to load ${tree}: ${result.error}`);
  return result.ok ? result.value : null;
});
