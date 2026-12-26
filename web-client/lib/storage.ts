import { parseJson } from "./values.ts";

/** Values remembered in this browser. Storage can be missing (server) or blocked (privacy settings), so nothing here throws. */

/** What the browser could not store, with null for a value that could not be removed. Kept until a reload. Always empty on the server. */
const unsaved = new Map<string, unknown>();

// Another tab changed or cleared the storage, so its value is newer. This runs before all subscribers, because it is added first.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    // Only events sent by `writeStored` have no storage area.
    if (e.storageArea === null) return;
    if (e.key === null) unsaved.clear();
    else unsaved.delete(e.key);
  });
}

export function readStored(key: string): unknown {
  if (unsaved.has(key)) return unsaved.get(key) ?? undefined;
  try {
    return parseJson(window.localStorage.getItem(key));
  } catch {
    return undefined;
  }
}

/** Saves a value as JSON, or removes it when null. Returns whether the browser stored that. If not, it lasts until a reload. */
export function writeStored(key: string, value: unknown): boolean {
  // The memory of the server is shared between users.
  if (typeof window === "undefined") return false;
  let isStored = true;
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(value));
    unsaved.delete(key);
  } catch {
    unsaved.set(key, value);
    isStored = false;
  }
  // Browsers only report changes made by other tabs.
  window.dispatchEvent(new StorageEvent("storage", { key }));
  return isStored;
}

/** Calls `listener` when the value changes, in this tab or another one. */
export function subscribeStored(key: string, listener: () => void) {
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === key) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}
