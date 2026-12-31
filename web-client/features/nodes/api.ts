import { request, requestJson, unlessLoggedOut } from "@/lib/api";
import { UNEXPECTED_RESPONSE, success, type Result } from "@/lib/result";
import { isRecord, isText } from "@/lib/values";
import { readNodes, type Node, type StoredNode, type TreeName } from "./node";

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

export const fetchNodes = <T extends TreeName>(tree: T): Promise<Result<Node<T>[]>> =>
  requestJson(`/nodes?tree=${tree}`, (raw) => readNodes(raw, tree));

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
