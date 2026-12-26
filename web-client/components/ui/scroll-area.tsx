"use client";

import { ScrollArea as BaseScrollArea } from "@base-ui/react/scroll-area";
import type { ReactNode, Ref } from "react";
import { cn } from "@/lib/cn";

/** Fills the rest of its container, and scrolls with the scrollbar of the browser, like the pages, dialogs and text areas. */
export const ScrollArea = ({ children, className, ref }: { children: ReactNode; className?: string; ref?: Ref<HTMLDivElement> }) => (
  // Not a tab stop of its own: there is always a control inside, and moving the focus to one scrolls to it.
  <div ref={ref} tabIndex={-1} className={cn("min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain outline-none", className)}>
    {children}
  </div>
);

/** For drop-down lists only: a thin scrollbar without arrows, which shows while the pointer is over the list. */
export function PopupScrollArea({ children }: { children: ReactNode }) {
  return (
    <BaseScrollArea.Root className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <BaseScrollArea.Viewport
        tabIndex={-1}
        className="min-h-0 w-full flex-1 !overflow-x-hidden overscroll-contain outline-none data-[has-overflow-y]:pr-1.5"
      >
        <BaseScrollArea.Content className="w-full !min-w-0">{children}</BaseScrollArea.Content>
      </BaseScrollArea.Viewport>

      <BaseScrollArea.Scrollbar
        orientation="vertical"
        className="pointer-events-none flex w-1.5 justify-center py-1 pr-px pl-px opacity-0 data-[hovering]:pointer-events-auto data-[hovering]:opacity-100 data-[scrolling]:pointer-events-auto data-[scrolling]:opacity-100"
      >
        <BaseScrollArea.Thumb className="w-full rounded-[2px] bg-neutral-700/80 hover:bg-neutral-500 active:bg-neutral-400 data-[scrolling]:bg-neutral-500" />
      </BaseScrollArea.Scrollbar>
    </BaseScrollArea.Root>
  );
}
