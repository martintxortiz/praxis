import { follow } from "@/lib/follow";

/** Calls `tick` often enough to never skip a second. Only what changes is drawn again. */
export const onTick = (tick: () => void) => {
  const timer = setInterval(tick, 200);
  return () => clearInterval(timer);
};

/** The time in UTC, by the clock of this computer. */
export function Clock() {
  const time = follow(onTick, () => new Date().toISOString().slice(11, 19));
  return <span class="tabular-nums">{time()}</span>;
}
