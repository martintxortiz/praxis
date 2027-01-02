import { createSignal, onCleanup, untrack, type Accessor } from "solid-js";
import { readStored, subscribeStored } from "./storage";

const EARLY_MS = 16;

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

// Calls its listeners at each whole multiple of `ms`, such as every full second of the clock that `now` reads.
// A hidden page gets no calls, and one as soon as it is visible again.
export function visibilityInterval(ms: number, now = Date.now) {
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const schedule = () => {
    clearTimeout(timer);
    if (document.hidden || listeners.size === 0) return;
    const rest = ms - (now() % ms);
    // A timer may run a moment too early. It then waits for the next multiple instead of this one again.
    timer = setTimeout(run, rest < EARLY_MS ? rest + ms : rest);
  };
  const run = () => {
    notify();
    schedule();
  };
  const handleVisibility = () => (document.hidden ? clearTimeout(timer) : run());
  return (listener: () => void) => {
    listeners.add(listener);
    if (listeners.size === 1) {
      document.addEventListener("visibilitychange", handleVisibility);
      schedule();
    }
    return () => {
      listeners.delete(listener);
      if (listeners.size > 0) return;
      document.removeEventListener("visibilitychange", handleVisibility);
      clearTimeout(timer);
    };
  };
}

export const onSecond = visibilityInterval(1000);
