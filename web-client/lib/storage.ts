import { parseJson } from "./values.ts";

const unsaved = new Map<string, unknown>();

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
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

export function writeStored(key: string, value: unknown): boolean {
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
  window.dispatchEvent(new StorageEvent("storage", { key }));
  return isStored;
}

export function subscribeStored(key: string, listener: () => void) {
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === key) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => window.removeEventListener("storage", onStorage);
}
