"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";
import { collapsedGroupsKey, treeLayoutKey } from "./storage-keys";
import {
  EMPTY_TREE_LAYOUT,
  normalizeTreeLayout,
  type TreeLayout,
} from "./tree";

const listeners = new Map<string, Set<() => void>>();
const cache = new Map<string, { raw: string; value: unknown }>();
const EMPTY_IDS: readonly string[] = [];
const subscribeNoop = () => () => {};
const getClientHydrated = () => true;
const getServerHydrated = () => false;

/** False during SSR/initial hydration pass, true as soon as client storage is readable. */
export function useIsHydrated() {
  return useSyncExternalStore(
    subscribeNoop,
    getClientHydrated,
    getServerHydrated,
  );
}

function notify(key: string) {
  listeners.get(key)?.forEach((fn) => fn());
}

function subscribeKey(key: string, onChange: () => void) {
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

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    const hit = cache.get(key);
    if (hit?.raw === raw) return hit.value as T;
    const value = JSON.parse(raw) as T;
    cache.set(key, { raw, value });
    return value;
  } catch {
    return fallback;
  }
}

function writeStorage(key: string, value: unknown) {
  try {
    const raw = JSON.stringify(value);
    localStorage.setItem(key, raw);
    cache.set(key, { raw, value });
    notify(key);
  } catch {}
}

function normalizeIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((id): id is string => typeof id === "string");
}

/** JSON-backed `localStorage` hook synced across components and tabs. */
export function useStorage<T>(key: string, fallback: T) {
  const subscribe = useCallback(
    (onChange: () => void) => subscribeKey(key, onChange),
    [key],
  );
  const getSnapshot = useCallback(
    () => readStorage(key, fallback),
    [key, fallback],
  );
  const getServerSnapshot = useCallback(() => fallback, [fallback]);

  const value = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const setValue = useCallback((next: T) => writeStorage(key, next), [key]);

  return [value, setValue] as const;
}

/** Remove `groupId` from the collapsed set so the group opens immediately. */
export function expandStoredGroup(scope: string, groupId: string) {
  const key = collapsedGroupsKey(scope);
  const current = normalizeIds(readStorage<unknown>(key, EMPTY_IDS));
  if (!current.includes(groupId)) return;
  writeStorage(
    key,
    current.filter((id) => id !== groupId),
  );
}

/** Persist collapsed folder IDs (default empty = all groups expanded, including new ones). */
export function useCollapsedGroups(scope: string) {
  const key = collapsedGroupsKey(scope);
  const [saved, setSaved] = useStorage<unknown>(key, EMPTY_IDS);

  const collapsedIds = useMemo(() => new Set(normalizeIds(saved)), [saved]);

  const setCollapsed = useCallback(
    (ids: Iterable<string>) => setSaved([...new Set(ids)]),
    [setSaved],
  );

  const expandGroup = useCallback(
    (id: string) => expandStoredGroup(scope, id),
    [scope],
  );

  const toggleGroup = useCallback(
    (id: string) => {
      const next = new Set(normalizeIds(readStorage<unknown>(key, EMPTY_IDS)));
      if (next.has(id)) next.delete(id);
      else next.add(id);
      writeStorage(key, [...next]);
    },
    [key],
  );

  return { collapsedIds, setCollapsed, expandGroup, toggleGroup };
}

export function useTreeLayout(scope: string) {
  const [saved, setSaved] = useStorage<unknown>(
    treeLayoutKey(scope),
    EMPTY_TREE_LAYOUT,
  );
  const layout = useMemo(() => normalizeTreeLayout(saved), [saved]);
  const setLayout = useCallback(
    (next: TreeLayout) => setSaved(next),
    [setSaved],
  );
  return [layout, setLayout] as const;
}
