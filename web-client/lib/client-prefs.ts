"use client";

import { useCallback, useState, useSyncExternalStore } from "react";
import { writeTreePrefsCookie, type TreePrefs } from "./tree";

const listeners = new Map<string, Set<() => void>>();

function subscribeStorage(key: string, onChange: () => void) {
  let set = listeners.get(key);
  if (!set) listeners.set(key, (set = new Set()));
  set.add(onChange);

  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === key) onChange();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    set.delete(onChange);
    if (set.size === 0) listeners.delete(key);
    window.removeEventListener("storage", onStorage);
  };
}

function readPrimitive<T extends string | number | boolean>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === typeof fallback ? (parsed as T) : fallback;
  } catch {
    return fallback;
  }
}

export function useLocalStorage<T extends string | number | boolean>(key: string, fallback: T) {
  const value = useSyncExternalStore(
    useCallback((onChange: () => void) => subscribeStorage(key, onChange), [key]),
    useCallback(() => readPrimitive(key, fallback), [key, fallback]),
    () => fallback,
  );
  const setValue = useCallback(
    (next: T) => {
      try {
        localStorage.setItem(key, JSON.stringify(next));
        listeners.get(key)?.forEach((fn) => fn());
      } catch {}
    },
    [key],
  );
  return [value, setValue] as const;
}

export function useTreePrefs(scope: string, initialPrefs: TreePrefs) {
  const [prefs, setPrefs] = useState(initialPrefs);

  const updatePrefs = useCallback(
    (updater: (prev: TreePrefs) => TreePrefs) => {
      setPrefs((prev) => {
        const next = updater(prev);
        writeTreePrefsCookie(scope, next);
        return next;
      });
    },
    [scope],
  );

  return [prefs, updatePrefs] as const;
}
