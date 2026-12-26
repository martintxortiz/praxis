"use client";

import { ScrollArea as BaseScrollArea } from "@base-ui/react/scroll-area";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";

type ScrollAreaProps = {
  children: ReactNode;
  className?: string;
  contentClassName?: string;
};

export function ScrollArea({ children, className, contentClassName }: ScrollAreaProps) {
  return (
    <BaseScrollArea.Root className={cn("relative flex min-h-0 flex-1 flex-col overflow-hidden", className)}>
      {/* Not a tab stop of its own: there is always a control inside, and moving the focus to one scrolls to it. */}
      <BaseScrollArea.Viewport tabIndex={-1} className="min-h-0 w-full flex-1 !overflow-x-hidden overscroll-contain outline-none data-[has-overflow-y]:pr-1.5">
        <BaseScrollArea.Content className={cn("w-full !min-w-0", contentClassName)}>{children}</BaseScrollArea.Content>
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
