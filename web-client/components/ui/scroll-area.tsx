import type { JSX } from "@solidjs/web";
import { cn } from "@/lib/cn";

/** Fills the rest of its container, and scrolls with the scrollbar of the browser. */
export const ScrollArea = (props: { children: JSX.Element; class?: string; ref?: (element: HTMLDivElement) => void }) => (
  // Not a tab stop of its own: there is always a control inside, and moving the focus to one scrolls to it.
  <div
    ref={(element) => props.ref?.(element)}
    tabindex={-1}
    class={cn("min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain outline-none", props.class)}
  >
    {props.children}
  </div>
);
