import { createEffect, createSignal } from "solid-js";
import { rowHeight } from "@/components/ui/tree-row";

/** Rows above and below the visible ones that are rendered too, so that scrolling does not show empty space. */
const MARGIN = 30;
/** The view follows in steps of this many rows, so that most scroll events change nothing. */
const STEP = 10;
/** Before the height of the tree is known. Fills a panel of 2160 pixels. */
const INITIAL_ROWS = 80;

/** Which rows of a long tree or list to render: from `first` up to, but not including, `end`. Put `scrollRef` on the element that scrolls. */
export function createRowsInView(count: () => number) {
  const [scroller, scrollRef] = createSignal<HTMLElement | null>(null, { ownedWrite: true });
  const [start, setStart] = createSignal(0);
  const [size, setSize] = createSignal(INITIAL_ROWS);

  createEffect(scroller, (element) => {
    if (!element) return;
    const update = () => {
      if (element.clientHeight === 0) return; // In a panel that is hidden now.
      const height = rowHeight();
      setStart(Math.max(0, Math.floor(element.scrollTop / height / STEP) * STEP - MARGIN));
      setSize(Math.ceil(element.clientHeight / height) + STEP + MARGIN * 2);
    };
    const observer = new ResizeObserver(update); // Also runs once at the start.
    observer.observe(element);
    element.addEventListener("scroll", update, { passive: true });
    return () => {
      observer.disconnect();
      element.removeEventListener("scroll", update);
    };
  });

  // When the tree gets shorter, the browser scrolls to its new end, but only tells so after showing it.
  const first = () => Math.max(0, Math.min(start(), count() - size()));
  return { scrollRef, first, end: () => Math.min(first() + size(), count()) };
}
