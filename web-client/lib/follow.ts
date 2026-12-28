import { createSignal, onCleanup, type Accessor } from "solid-js";
import { readStored, subscribeStored } from "./storage";

/** Makes something from outside of the components reactive. `read` runs again after each change, so it should be fast. */
export function follow<T>(subscribe: (listener: () => void) => () => void, read: () => T): Accessor<T> {
  const [value, setValue] = createSignal(() => read());
  onCleanup(subscribe(() => setValue(() => read())));
  return value;
}

/** A plain value remembered in this browser, checked by `read`. */
export const createStored = <T extends string | number | boolean>(key: string, read: (raw: unknown) => T): Accessor<T> =>
  follow(
    (listener) => subscribeStored(key, listener),
    () => read(readStored(key)),
  );
