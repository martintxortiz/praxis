"use client";

import { ScrollArea as BaseScrollArea } from "@base-ui/react/scroll-area";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { FOCUS_RING } from "@/lib/ui";

type ScrollAreaProps = {
  children: ReactNode;
  className?: string;
  contentClassName?: string;
};

export function ScrollArea({
  children,
  className,
  contentClassName,
}: ScrollAreaProps) {
  return (
    <BaseScrollArea.Root
      className={cn("relative min-h-0 flex-1 overflow-hidden", className)}
    >
      <BaseScrollArea.Viewport
        className={cn(
          "h-full w-full !overflow-x-hidden overscroll-contain focus-visible:-outline-offset-1 data-[has-overflow-y]:pr-1.5",
          FOCUS_RING,
        )}
      >
        <BaseScrollArea.Content
          className={cn("w-full !min-w-0", contentClassName)}
        >
          {children}
        </BaseScrollArea.Content>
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
