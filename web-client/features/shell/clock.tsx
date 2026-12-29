import { follow } from "@/lib/follow";

const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;

function notify() {
  for (const listener of listeners) listener();
}

function schedule() {
  clearTimeout(timer);
  timer = undefined;
  if (listeners.size === 0 || (typeof document !== "undefined" && document.hidden)) return;
  const delay = 1000 - (Date.now() % 1000);
  timer = setTimeout(() => {
    notify();
    schedule();
  }, delay < 16 ? delay + 1000 : delay);
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && listeners.size > 0) notify();
    schedule();
  });
}

export const onTick = (tick: () => void) => {
  listeners.add(tick);
  if (timer === undefined) schedule();
  return () => {
    listeners.delete(tick);
    if (listeners.size === 0) {
      clearTimeout(timer);
      timer = undefined;
    }
  };
};

export function Clock() {
  const time = follow(onTick, () => new Date().toISOString().slice(11, 19));
  return <span class="tabular-nums">{time()}</span>;
}
