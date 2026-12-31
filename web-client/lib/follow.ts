import { createSignal, onCleanup, untrack, type Accessor } from "solid-js";
import type { Result } from "./result";
import { readStored, subscribeStored } from "./storage";

export function follow<T>(subscribe: (listener: () => void) => () => void, read: () => T): Accessor<T> {
  const [value, setValue] = createSignal<T>(untrack(read) as never);
  onCleanup(subscribe(() => setValue(() => read())));
  return value;
}

export const createStored = <T extends string | number | boolean>(key: string, read: (raw: unknown) => T): Accessor<T> =>
  follow(
    (listener) => subscribeStored(key, listener),
    () => read(readStored(key)),
  );

export function visibilityInterval(ms: number) {
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setInterval> | undefined;
  return (listener: () => void) => {
    listeners.add(listener);
    timer ??= setInterval(() => {
      if (document.hidden) return;
      for (const notify of listeners) notify();
    }, ms);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0 && timer !== undefined) {
        clearInterval(timer);
        timer = undefined;
      }
    };
  };
}

const tickListeners = new Set<() => void>();
let tickTimer: ReturnType<typeof setTimeout> | undefined;

function notifyTicks() {
  for (const listener of tickListeners) listener();
}

function scheduleTick() {
  clearTimeout(tickTimer);
  tickTimer = undefined;
  if (tickListeners.size === 0 || (typeof document !== "undefined" && document.hidden)) return;
  const delay = 1000 - (Date.now() % 1000);
  tickTimer = setTimeout(() => {
    notifyTicks();
    scheduleTick();
  }, delay < 16 ? delay + 1000 : delay);
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && tickListeners.size > 0) notifyTicks();
    scheduleTick();
  });
}

// Notifies listeners on each whole UTC second while the tab is visible.
export function onTick(listener: () => void) {
  tickListeners.add(listener);
  if (tickTimer === undefined) scheduleTick();
  return () => {
    tickListeners.delete(listener);
    if (tickListeners.size === 0) {
      clearTimeout(tickTimer);
      tickTimer = undefined;
    }
  };
}

// Loads a Result resource once on mount, discarding stale responses after unmount or newer loads.
export function createLoader<T>(fetchData: () => Promise<Result<T>>, onLoaded?: (result: Result<T>, previous: Result<T> | undefined) => void) {
  const [state, setState] = createSignal<Result<T>>();
  let isLeft = false;
  let generation = 0;
  onCleanup(() => void (isLeft = true));
  const reload = async () => {
    const current = ++generation;
    const result = await fetchData();
    if (isLeft || current !== generation) return;
    onLoaded?.(result, untrack(state));
    setState(() => result);
  };
  void reload();
  const data = () => {
    const current = state();
    return current?.ok ? current.value : null;
  };
  const error = () => {
    const current = state();
    return current && !current.ok ? current : null;
  };
  return { state, data, error, reload };
}
