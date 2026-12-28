import { CONNECTION_LOST, errorMessage, failure, success, type Result } from "@/lib/result";
import { LOGIN } from "@/lib/routes";
import { isRecord, isText } from "@/lib/values";
import { readNodes, type Node, type StoredNode, type TreeName } from "./node";

/** Requests to the API, and those for the trees. */

const TIMEOUT_MS = 10_000;

export async function request(path: string, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" = "GET", body?: unknown): Promise<Result<unknown>> {
  let response: Response;
  try {
    response = await fetch(`/api/v1${path}`, {
      method,
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    return CONNECTION_LOST;
  }
  if (response.status === 401) location.replace(LOGIN); // The session ended. Before that, the browser asks about changes that are not saved.
  if (response.status === 204) return success(null);
  const data: unknown = await response.json().catch(() => null);
  if (response.ok) return success(data);
  // The API explains its errors, so one without a text comes from the proxy in front of it.
  const text = response.status >= 500 ? "Couldn’t reach the Praxis API." : `Request failed (${response.status})`;
  return failure(errorMessage(data) ?? text, response.status);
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

/** Without a session the login replaces the page, so what was loading keeps waiting instead of showing an error. */
export const unlessLoggedOut = <T>(result: Result<T>) => (!result.ok && result.status === 401 ? new Promise<never>(() => {}) : result);

/** A node for the page that shows it. */
export const loadNode = async (id: string) => unlessLoggedOut(await fetchNode(id));

/** The nodes of a tree for the page, or null when they cannot be loaded. */
export async function loadNodes<T extends TreeName>(tree: T): Promise<readonly Node<T>[] | null> {
  const result = await unlessLoggedOut(await fetchNodes(tree));
  if (!result.ok) console.error(`Failed to load ${tree}: ${result.error}`);
  return result.ok ? result.value : null;
}
