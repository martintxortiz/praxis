"use client";

import { useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { writeStored } from "@/lib/storage";
import { useStored } from "@/lib/use-stored";
import { clamp, isFiniteNumber } from "@/lib/values";

export interface PanelWidth {
  /** Where the width is remembered in this browser. */
  readonly storageKey: string;
  readonly initial: number;
  readonly min: number;
  readonly max: number;
}

/** Room kept for the two rails and the smallest useful main area. */
const RESERVED = 232;
const KEYBOARD_STEP = 16;

/** Panel beside the main area. Dragging the edge that faces the main area changes its width; a double click resets it. */
export function ResizablePanel({
  label,
  side,
  width: { storageKey, initial, min, max },
  maxWidth,
  className,
  children,
  ...rest
}: {
  label: string;
  side: "left" | "right";
  width: PanelWidth;
  /** CSS limit that keeps the main area visible in small windows. */
  maxWidth: string;
  className?: string;
  children: ReactNode;
  [data: `data-${string}`]: string;
}) {
  const panelRef = useRef<HTMLElement>(null);
  const stored = useStored(storageKey, (raw) => (isFiniteNumber(raw) && raw > 0 ? clamp(raw, min, max) : initial));
  const [draggedWidth, setDraggedWidth] = useState<number | null>(null);
  const width = draggedWidth ?? stored;
  /** How much wider the panel is than the pointer says, so that it does not jump when the drag starts. */
  const grabOffset = useRef(0);

  const fit = (value: number) => clamp(value, min, Math.max(min, Math.min(max, window.innerWidth - RESERVED)));
  const widthAt = (pointerX: number) => {
    const { left = 0, right = 0 } = panelRef.current?.getBoundingClientRect() ?? {};
    return side === "left" ? pointerX - left : right - pointerX;
  };
  const currentWidth = () => panelRef.current?.getBoundingClientRect().width ?? initial;
  const stopDragging = () => {
    if (draggedWidth === null) return;
    writeStored(storageKey, draggedWidth);
    setDraggedWidth(null);
  };

  return (
    <aside
      ref={panelRef}
      aria-label={label}
      className={cn("group/panel relative flex min-h-0 shrink-0 flex-col border-line", side === "left" ? "border-r" : "border-l", className)}
      // Before the stored width is known, the script in app/layout.tsx may already have set the variable.
      style={{ width: width === null ? `var(--panel-width, ${initial}px)` : width, maxWidth }}
      {...rest}
    >
      {children}
      <div
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label={`Resize ${label.toLowerCase()}`}
        aria-valuenow={Math.round(width ?? initial)}
        aria-valuemin={min}
        aria-valuemax={max}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          grabOffset.current = currentWidth() - widthAt(e.clientX);
          setDraggedWidth(currentWidth());
        }}
        onPointerMove={(e) => {
          if (draggedWidth !== null) setDraggedWidth(fit(widthAt(e.clientX) + grabOffset.current));
        }}
        onLostPointerCapture={stopDragging}
        onDoubleClick={() => writeStored(storageKey, initial)}
        onKeyDown={(e) => {
          const wider = side === "left" ? "ArrowRight" : "ArrowLeft";
          if (!["ArrowLeft", "ArrowRight", "Home"].includes(e.key)) return;
          e.preventDefault();
          writeStored(storageKey, fit(e.key === "Home" ? initial : currentWidth() + (e.key === wider ? KEYBOARD_STEP : -KEYBOARD_STEP)));
        }}
        className={cn(
          // Easier to grab from the main area. Inside the panel it would cover the scrollbar.
          "group absolute top-0 bottom-0 z-10 w-3 cursor-col-resize touch-none select-none focus-visible:outline-none",
          side === "left" ? "-right-2.25" : "-left-2.25",
        )}
      >
        <div
          className={cn(
            "absolute top-0 bottom-0 w-px",
            side === "left" ? "right-2" : "left-2",
            draggedWidth === null ? "bg-transparent group-hover:bg-accent group-focus-visible:bg-accent" : "bg-accent",
          )}
        />
      </div>
    </aside>
  );
}
