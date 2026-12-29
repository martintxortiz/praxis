import type { JSX } from "@solidjs/web";
import { cn } from "@/lib/cn";
import { overflowAnimation } from "./marquee";

const OVERFLOW_DELAY_MS = 200;
const BOX = "[data-overflow]";
const TRIGGERS = "button, a, [role='option'], [role='treeitem'], [role='menuitem']";

export const OverflowText = (props: { children: JSX.Element; class?: string }) => (
  <span
    data-overflow=""
    class={cn("group/overflow block min-w-0 overflow-hidden text-ellipsis whitespace-nowrap data-[sliding]:text-clip", props.class)}
  >
    <span class="group-data-[sliding]/overflow:block group-data-[sliding]/overflow:w-max">{props.children}</span>
  </span>
);

function slide(box: HTMLElement): () => void {
  const track = box.firstElementChild;
  if (!(track instanceof HTMLElement) || !box.isConnected || box.clientWidth === 0 || !overflowAnimation(box.scrollWidth, box.clientWidth)) {
    return () => {};
  }
  let animation: Animation | undefined;
  let shift: number | undefined;
  const observer = new ResizeObserver(() => {
    if (!box.isConnected || box.clientWidth === 0 || !hovered?.isConnected) {
      leave();
      return;
    }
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
    if (hovered !== trigger || !trigger.isConnected || document.hidden) return;
    const boxes = trigger.matches(BOX) ? [trigger] : [...trigger.querySelectorAll(BOX)];
    stops = boxes.filter((box) => box instanceof HTMLElement).map(slide);
  }, OVERFLOW_DELAY_MS);
  stops = [() => clearTimeout(timer)];
});
document.addEventListener("pointerout", (e) => {
  if (!e.relatedTarget) leave();
});
document.addEventListener("pointercancel", leave);
document.addEventListener("dragstart", leave);
document.addEventListener("scroll", leave, true);
window.addEventListener("blur", leave);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) leave();
});
