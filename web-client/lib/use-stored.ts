import { useCallback, useSyncExternalStore } from "react";
import { readStored, subscribeStored } from "./storage";

/** A plain value remembered in this browser, checked by `read`. */
export function useStored<T extends string | number | boolean>(key: string, read: (raw: unknown) => T): T {
  const subscribe = useCallback((listener: () => void) => subscribeStored(key, listener), [key]);
  return useSyncExternalStore(subscribe, () => read(readStored(key)));
}
