import type { JSX } from "@solidjs/web";
import { createEffect, createSignal } from "solid-js";
import { cn } from "@/lib/cn";
import { FOCUS_RING } from "./styles";

export const TREE_ROW = cn(
  "relative flex h-6.5 w-full cursor-pointer select-none items-center gap-2 rounded-[2px] pr-1.5 text-left text-[13px]",
  FOCUS_RING,
);

const ROW_REM = 1.625;
export const rowsHeight = (count: number) => `calc(${count} * (${ROW_REM}rem + 1px))`;
export const rowHeight = () => ROW_REM * parseFloat(getComputedStyle(document.documentElement).fontSize) + 1;

const INDENT = 23;

export const treeIndent = (depth: number, base = 6) => base + depth * INDENT;

export const TreeBranch = (props: { indent: number; children: JSX.Element }) => (
  <div class="relative flex flex-col gap-px">
    <span aria-hidden="true" class="pointer-events-none absolute top-0 bottom-0 w-px bg-line-subtle" style={{ left: `${props.indent + 8}px` }} />
    {props.children}
  </div>
);

const VIEW_MARGIN = 30;
const VIEW_STEP = 10;
const INITIAL_ROWS = 80;

export function createRowsInView(count: () => number) {
  const [scroller, scrollRef] = createSignal<HTMLElement | null>(null, { ownedWrite: true });
  const [start, setStart] = createSignal(0);
  const [size, setSize] = createSignal(INITIAL_ROWS);

  createEffect(scroller, (element) => {
    if (!element) return;
    const update = () => {
      if (element.clientHeight === 0) return;
      const height = rowHeight();
      setStart(Math.max(0, Math.floor(element.scrollTop / height / VIEW_STEP) * VIEW_STEP - VIEW_MARGIN));
      setSize(Math.ceil(element.clientHeight / height) + VIEW_STEP + VIEW_MARGIN * 2);
    };
    const observer = new ResizeObserver(update);
    observer.observe(element);
    element.addEventListener("scroll", update, { passive: true });
    return () => {
      observer.disconnect();
      element.removeEventListener("scroll", update);
    };
  });

  const first = () => Math.max(0, Math.min(start(), count() - size()));
  return { scrollRef, first, end: () => Math.min(first() + size(), count()) };
}
