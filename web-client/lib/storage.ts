import { parseJson } from "./values.ts";

/** Values remembered in this browser. Storage can be missing (server) or blocked (privacy settings), so nothing here throws. */

export function readStored(key: string): unknown {
  try {
    return parseJson(window.localStorage.getItem(key));
  } catch {
    return undefined;
  }
}

/** Saves a value as JSON, or removes it when null. Returns whether that worked. */
export function writeStored(key: string, value: unknown): boolean {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(value));
    // Browsers only report changes made by other tabs.
    window.dispatchEvent(new StorageEvent("storage", { key }));
    return true;
  } catch {
    return false;
  }
}

/** Calls `listener` when the value changes, in this tab or another one. */
export function subscribeStored(key: string, listener: () => void) {
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === key) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}
