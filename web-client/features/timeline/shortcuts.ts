import { timeline } from "./timeline.ts";

const STEPS = 200;
const FAST = 10;

// The same keys work on the timeline and anywhere in a workspace that is not being edited.
export function timelineShortcut(e: KeyboardEvent): (() => void) | undefined {
  if (e.ctrlKey || e.metaKey || e.altKey) return undefined;
  if (e.key === " ") return () => !e.repeat && timeline.togglePlaying();
  if (e.key === "End") return () => timeline.goLive();
  const { start, end } = timeline.window;
  if (e.key === "Home") return () => timeline.goTo(start);
  const step = ((end - start) / STEPS) * (e.shiftKey ? FAST : 1);
  const at = timeline.at ?? timeline.now();
  if (e.key === "ArrowLeft") return () => timeline.goTo(at - step);
  // Nothing is later than now.
  if (e.key === "ArrowRight" && !timeline.isLive) return () => timeline.goTo(at + step);
  return undefined;
}
