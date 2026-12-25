import { isRecord, parseJson } from "../../lib/values.ts";
import { ROOT, type Drop, type SiblingOrder, type Tree } from "./tree.ts";

/** How the user arranged a tree. Kept in a cookie, so that the server already renders it that way. */
export interface TreePrefs {
  /** Closed folders. */
  readonly collapsed: readonly string[];
  readonly order: SiblingOrder;
  /** New parents of items that were moved, in trees that cannot be saved on the server. */
  readonly parents: Readonly<Record<string, string>>;
}

export const treeCookie = (name: string) => `praxis_tree_${name}`;

const texts = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter((item) => typeof item === "string") : []);
const entries = (raw: unknown): [string, unknown][] => (isRecord(raw) ? Object.entries(raw) : []);

export function readTreePrefs(cookie: string | undefined): TreePrefs {
  let saved = parseJson(cookie);
  if (saved === undefined && cookie) {
    try {
      saved = parseJson(decodeURIComponent(cookie));
    } catch {}
  }
  const { collapsed, order, parents } = isRecord(saved) ? saved : {};
  return {
    collapsed: texts(collapsed),
    order: Object.fromEntries(entries(order).map(([id, ids]) => [id, texts(ids)])),
    parents: Object.fromEntries(entries(parents).filter((entry): entry is [string, string] => typeof entry[1] === "string")),
  };
}

export const NO_PREFS = readTreePrefs(undefined);

export const withOpened = (prefs: TreePrefs, id: string): TreePrefs =>
  prefs.collapsed.includes(id) ? { ...prefs, collapsed: prefs.collapsed.filter((other) => other !== id) } : prefs;

/** Remembers the order after a drop, and forgets items that no longer exist. */
export function withDrop(prefs: TreePrefs, tree: Tree, { parentId, siblingIds }: Drop): TreePrefs {
  const order = Object.entries({ ...prefs.order, [parentId]: siblingIds })
    .filter(([id]) => id === ROOT || tree.byId.has(id))
    .map(([id, ids]) => [id, ids.filter((childId) => tree.byId.has(childId))]);
  return { ...prefs, order: Object.fromEntries(order) };
}
