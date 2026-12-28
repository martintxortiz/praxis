import { readStored, writeStored } from "../../lib/storage.ts";
import { isRecord, parseJson } from "../../lib/values.ts";
import { ROOT, type Drop, type SiblingOrder, type Tree } from "./tree.ts";

export interface TreePrefs {
  readonly collapsed: readonly string[];
  readonly order: SiblingOrder;
}

const texts = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter((item) => typeof item === "string") : []);
const entries = (raw: unknown): [string, unknown][] => (isRecord(raw) ? Object.entries(raw) : []);

export function readTreePrefs(saved: unknown): TreePrefs {
  const { collapsed, order } = isRecord(saved) ? saved : {};
  return {
    collapsed: texts(collapsed),
    order: Object.fromEntries(entries(order).map(([id, ids]) => [id, texts(ids)])),
  };
}

export const NO_PREFS = readTreePrefs(undefined);

const storageKey = (name: string) => `praxis:tree-${name}`;

export const loadTreePrefs = (name: string) => readTreePrefs(readStored(storageKey(name)) ?? readCookie(name));
export const saveTreePrefs = (name: string, prefs: TreePrefs) => void writeStored(storageKey(name), prefs);

function readCookie(name: string): unknown {
  const value = document.cookie
    .split("; ")
    .find((cookie) => cookie.startsWith(`praxis_tree_${name}=`))
    ?.split("=")[1];
  try {
    return value && parseJson(decodeURIComponent(value));
  } catch {
    return undefined;
  }
}

export const withOpened = (prefs: TreePrefs, id: string): TreePrefs =>
  prefs.collapsed.includes(id) ? { ...prefs, collapsed: prefs.collapsed.filter((other) => other !== id) } : prefs;

export function withDrop(prefs: TreePrefs, tree: Tree, { parentId, siblingIds }: Drop): TreePrefs {
  const order = Object.entries({ ...prefs.order, [parentId]: siblingIds })
    .filter(([id]) => id === ROOT || tree.byId.has(id))
    .map(([id, ids]) => [id, ids.filter((childId) => tree.byId.has(childId))]);
  return { ...prefs, order: Object.fromEntries(order) };
}
