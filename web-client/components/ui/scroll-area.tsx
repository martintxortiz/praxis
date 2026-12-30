import type { JSX } from "@solidjs/web";
import { cn } from "@/lib/cn";

const SCROLLER = "min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain outline-none";

export const ScrollArea = (props: { children: JSX.Element; class?: string; ref?: (element: HTMLDivElement) => void }) => (
  <div ref={(element) => props.ref?.(element)} tabindex={-1} class={cn(SCROLLER, props.class)}>
    {props.children}
  </div>
);

// The outer box exposes the full width as 100cqi, and 100% inside the scroller excludes the vertical scrollbar.
// Taking that difference out of the right padding keeps the content in place when a scrollbar appears.
export const PaddedScrollArea = (props: { children: JSX.Element; class?: string; right?: string; ref?: (element: HTMLDivElement) => void }) => (
  <div class="@container flex min-h-0 flex-1 flex-col">
    <div ref={(element) => props.ref?.(element)} tabindex={-1} class={SCROLLER}>
      <div class={cn("pb-3", props.class ?? "pl-3")} style={{ "padding-right": `max(1px, ${props.right ?? "0.75rem"} - (100cqi - 100%))` }}>
        {props.children}
      </div>
    </div>
  </div>
);
