import { readStored, writeStored } from "../../lib/storage.ts";
import { isFiniteNumber, isRecord } from "../../lib/values.ts";

const CLOCK_KEY = "praxis:clock";

// UTC and local time keep T0, so that the mission clock still has it when it is chosen again.
export type Clock = { readonly mode: "utc" | "local"; readonly zero: number | null } | { readonly mode: "mission"; readonly zero: number };
export const UTC: Clock = { mode: "utc", zero: null };

export function readClock(raw: unknown): Clock {
  if (!isRecord(raw)) return UTC;
  const zero = isFiniteNumber(raw.zero) ? Math.trunc(raw.zero) : null;
  if (raw.mode === "mission" && zero !== null) return { mode: "mission", zero };
  return { mode: raw.mode === "local" ? "local" : "utc", zero };
}

let current = readClock(readStored(CLOCK_KEY));
const listeners = new Set<() => void>();

// The whole app writes its times with this clock. Only labels change, because samples keep their absolute time.
export const clock = {
  get current(): Clock {
    return current;
  },
  choose(mode: Clock["mode"], zero = current.zero) {
    current = readClock({ mode, zero });
    writeStored(CLOCK_KEY, current);
    for (const listener of listeners) listener();
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};
