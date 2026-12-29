import { CONNECTION_LOST, UNEXPECTED_RESPONSE, errorMessage, failure, success, type Result } from "@/lib/result";
import { LOGIN } from "@/lib/routes";
import { isRecord, isText } from "@/lib/values";
import { readNodes, type Node, type StoredNode, type TreeName } from "./node";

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
  if (response.status === 401) location.replace(LOGIN);
  if (response.status === 204) return success(null);
  const data: unknown = await response.json().catch(() => null);
  if (response.ok) return success(data);
  const text = response.status >= 500 ? "Couldn’t reach the Praxis API." : `Request failed (${response.status})`;
  return failure(errorMessage(data) ?? text, response.status);
}

function readStoredNode(result: Result<unknown>): Result<StoredNode> {
  if (!result.ok) return result;
  const node = result.value;
  if (!isRecord(node) || !isText(node.id) || !isText(node.type)) return UNEXPECTED_RESPONSE;
  return success({
    id: node.id,
    type: node.type,
    isArchived: node.archived === true,
    content: isRecord(node.content) ? node.content : {},
    updatedAt: isText(node.updated_at) ? node.updated_at : "",
  });
}

interface NodeChanges {
  readonly name?: string;
  readonly parent_id?: string;
  readonly content?: object;
  readonly archived?: boolean;
  readonly expected_updated_at?: string;
}

export const fetchNode = async (id: string) => readStoredNode(await request(`/nodes/${encodeURIComponent(id)}`));
export const patchNode = async (id: string, changes: NodeChanges) =>
  readStoredNode(await request(`/nodes/${encodeURIComponent(id)}`, "PATCH", changes));
export const patchNodes = (changes: readonly (NodeChanges & { readonly id: string })[]) => request("/nodes", "PATCH", changes);
export const postNode = async (node: NodeChanges & { readonly type: string }) => readStoredNode(await request("/nodes", "POST", node));

async function requestJson<T>(path: string, parse: (raw: unknown) => T | null): Promise<Result<T>> {
  const result = await request(path);
  if (!result.ok) return result;
  const parsed = parse(result.value);
  return parsed !== null ? success(parsed) : UNEXPECTED_RESPONSE;
}

export const fetchNodes = <T extends TreeName>(tree: T): Promise<Result<Node<T>[]>> =>
  requestJson(`/nodes?tree=${tree}`, (raw) => readNodes(raw, tree));

const unlessLoggedOut = <T>(result: Result<T>) => (!result.ok && result.status === 401 ? new Promise<never>(() => {}) : result);

export const loadJson = async <T>(path: string, parse: (raw: unknown) => T | null): Promise<Result<T>> =>
  unlessLoggedOut(await requestJson(path, parse));

export const loadNode = async (id: string) => unlessLoggedOut(await fetchNode(id));

export async function loadNodes<T extends TreeName>(tree: T): Promise<readonly Node<T>[] | null> {
  const result = await unlessLoggedOut(await fetchNodes(tree));
  if (!result.ok) console.error(`Failed to load ${tree}: ${result.error}`);
  return result.ok ? result.value : null;
}

export async function loadDeviceChannels(device: string): Promise<Result<ReadonlySet<string>>> {
  const result = await unlessLoggedOut(await request("/channels"));
  if (!result.ok) return result;
  const channels = Array.isArray(result.value) ? result.value.filter(isRecord) : [];
  return success(new Set(channels.flatMap(({ key, device: sender }) => (isText(key) && sender === device ? [key] : []))));
}
