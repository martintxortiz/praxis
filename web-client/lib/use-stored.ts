import { useCallback, useSyncExternalStore } from "react";
import { readStored, subscribeStored } from "./storage";

/**
 * A plain value remembered in this browser, checked by `read`.
 * Null on the server and during hydration, when the stored value is not known yet.
 */
export function useStored<T extends string | number | boolean>(key: string, read: (raw: unknown) => T): T | null {
  const subscribe = useCallback((listener: () => void) => subscribeStored(key, listener), [key]);
  return useSyncExternalStore(
    subscribe,
    () => read(readStored(key)),
    () => null,
  );
}
