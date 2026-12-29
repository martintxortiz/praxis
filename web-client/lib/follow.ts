import { createSignal, onCleanup, untrack, type Accessor } from "solid-js";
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
