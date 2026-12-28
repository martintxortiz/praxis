import type { JSX } from "@solidjs/web";
import { cn } from "@/lib/cn";
import { OVERFLOW_DELAY_MS, overflowAnimation } from "./marquee";

const BOX = "[data-overflow]";
/** Rows and controls around the text. The text slides while the pointer is anywhere on them. */
const TRIGGERS = "button, a, [role='option'], [role='treeitem'], [role='menuitem']";

/** Single-line text that ends with an ellipsis when it is cut, and slides back and forth under the pointer so that all of it can be read. */
export const OverflowText = (props: { children: JSX.Element; class?: string }) => (
  <span
    data-overflow=""
    class={cn("group/overflow block min-w-0 overflow-hidden text-ellipsis whitespace-nowrap data-[sliding]:text-clip", props.class)}
  >
    <span class="group-data-[sliding]/overflow:block group-data-[sliding]/overflow:w-max">{props.children}</span>
  </span>
);

/** Returns the function that stops it. */
function slide(box: HTMLElement): () => void {
  const track = box.firstElementChild;
  if (!(track instanceof HTMLElement) || !overflowAnimation(box.scrollWidth, box.clientWidth)) return () => {};
  let animation: Animation | undefined;
  let shift: number | undefined;
  // Also runs once at the start.
  const observer = new ResizeObserver(() => {
    const next = overflowAnimation(track.offsetWidth, box.clientWidth);
    if (next?.shift === shift) return;
    shift = next?.shift;
    animation?.cancel();
    animation = next ? track.animate([...next.keyframes], { duration: next.duration, iterations: Infinity }) : undefined;
  });
  box.dataset.sliding = "";
  observer.observe(box);
  observer.observe(track);
  return () => {
    observer.disconnect();
    animation?.cancel();
    delete box.dataset.sliding;
  };
}

// One listener for the whole page, because a long tree has a lot of these.
let hovered: Element | null = null;
let stops: (() => void)[] = [];

function leave() {
  hovered = null;
  for (const stop of stops) stop();
  stops = [];
}

document.addEventListener("pointerover", (e) => {
  const target = e.target instanceof Element ? e.target : null;
  const trigger = target?.closest(TRIGGERS) ?? target?.closest(BOX) ?? null;
  if (trigger === hovered) return;
  leave();
  hovered = trigger;
  if (!trigger || e.pointerType === "touch" || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const timer = setTimeout(() => {
    const boxes = trigger.matches(BOX) ? [trigger] : [...trigger.querySelectorAll(BOX)];
    stops = boxes.filter((box) => box instanceof HTMLElement).map(slide);
  }, OVERFLOW_DELAY_MS);
  stops = [() => clearTimeout(timer)];
});
document.addEventListener("pointerout", (e) => {
  if (!e.relatedTarget) leave(); // The pointer left the window.
});
document.addEventListener("pointercancel", leave);
document.addEventListener("dragstart", leave);
