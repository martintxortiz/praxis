import type { JSX } from "@solidjs/web";
import { cn } from "@/lib/cn";

export const ScrollArea = (props: { children: JSX.Element; class?: string; ref?: (element: HTMLDivElement) => void }) => (
  <div
    ref={(element) => props.ref?.(element)}
    tabindex={-1}
    class={cn("min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain outline-none", props.class)}
  >
    {props.children}
  </div>
);
