import { follow } from "@/lib/follow";

export const onTick = (tick: () => void) => {
  const timer = setInterval(tick, 200);
  return () => clearInterval(timer);
};

export function Clock() {
  const time = follow(onTick, () => new Date().toISOString().slice(11, 19));
  return <span class="tabular-nums">{time()}</span>;
}
