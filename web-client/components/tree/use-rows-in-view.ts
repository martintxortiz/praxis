import { useCallback, useState } from "react";
import { rowHeight } from "@/components/ui/tree-row";

/** Rows above and below the visible ones that are rendered too, so that scrolling does not show empty space. */
const MARGIN = 30;
/** The view follows in steps of this many rows, so that most scroll events change nothing. */
const STEP = 10;
/** Before the height of the tree is known, such as on the server. Fills a panel of 2160 pixels. */
const INITIAL_ROWS = 80;

/** Which rows of a long tree to render: from `first` up to, but not including, `end`. Put `scrollRef` on the element that scrolls. */
export function useRowsInView(count: number) {
  const [{ start, size }, setView] = useState({ start: 0, size: INITIAL_ROWS });

  const scrollRef = useCallback((element: HTMLElement | null) => {
    if (!element) return;
    const update = () => {
      if (element.clientHeight === 0) return; // In a panel that is hidden now.
      const height = rowHeight();
      const start = Math.max(0, Math.floor(element.scrollTop / height / STEP) * STEP - MARGIN);
      const size = Math.ceil(element.clientHeight / height) + STEP + MARGIN * 2;
      setView((current) => (current.start === start && current.size === size ? current : { start, size }));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    element.addEventListener("scroll", update, { passive: true });
    return () => {
      observer.disconnect();
      element.removeEventListener("scroll", update);
    };
  }, []);

  // When the tree gets shorter, the browser scrolls to its new end, but only tells so after showing it.
  const first = Math.max(0, Math.min(start, count - size));
  return { scrollRef, first, end: Math.min(first + size, count) };
}
