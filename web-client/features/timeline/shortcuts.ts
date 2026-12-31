import { timeline } from "./timeline.ts";

export const STEP_MS = 100;
const SMALL_STEP_MS = 10;
const LARGE_STEP_MS = 500;

// The same keys work on the timeline and anywhere in a workspace that is not being edited.
export function timelineShortcut(e: KeyboardEvent): (() => void) | undefined {
  if (e.ctrlKey || e.metaKey) return undefined;
  const step = e.altKey ? LARGE_STEP_MS : e.shiftKey ? SMALL_STEP_MS : STEP_MS;
  if (e.key === "ArrowLeft") return () => timeline.step(-step);
  if (e.key === "ArrowRight") return () => timeline.step(step);
  if (e.altKey) return undefined;
  if (e.shiftKey) {
    if (e.key === "ArrowUp") return () => timeline.changeSpeed(1);
    if (e.key === "ArrowDown") return () => timeline.changeSpeed(-1);
    if (e.key.toLowerCase() === "l") return () => timeline.goLive();
    return undefined;
  }
  if (e.key === " ") return () => !e.repeat && timeline.togglePlaying();
  if (e.key === "Home") return () => timeline.goTo(timeline.window.start);
  if (e.key === "End") return () => (timeline.recording ? timeline.goTo(timeline.recording.end) : timeline.goLive());
  return undefined;
}
