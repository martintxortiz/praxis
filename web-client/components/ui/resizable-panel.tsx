"use client";

import { useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { writeStored } from "@/lib/storage";
import { useStored } from "@/lib/use-stored";
import { clamp, isFiniteNumber } from "@/lib/values";

/** The width of a panel at the side, or the height of one at the bottom. */
export interface PanelSize {
  /** Where the size is remembered in this browser. */
  readonly storageKey: string;
  readonly initial: number;
  readonly min: number;
  readonly max: number;
}

/** Room kept for the two rails, or the two bars, and the smallest useful main area. */
const RESERVED = 232;
const KEYBOARD_STEP = 16;

/** What the arrow that makes the panel bigger is, and the one that makes it smaller. */
const ARROWS = { left: ["ArrowRight", "ArrowLeft"], right: ["ArrowLeft", "ArrowRight"], bottom: ["ArrowUp", "ArrowDown"] } as const;
const BORDERS = { left: "border-r", right: "border-l", bottom: "border-t" } as const;

/** Panel beside or below the main area. Dragging the edge that faces the main area changes its size; a double click resets it. */
export function ResizablePanel({
  label,
  side,
  size: { storageKey, initial, min, max },
  maxSize,
  collapsed = false,
  className,
  children,
  ...rest
}: {
  label: string;
  side: "left" | "right" | "bottom";
  size: PanelSize;
  /** CSS limit that keeps the main area visible in small windows. */
  maxSize: string;
  /** Fit the remaining controls and keep the saved size for when the panel reopens. */
  collapsed?: boolean;
  className?: string;
  children: ReactNode;
  [data: `data-${string}`]: string;
}) {
  const isBottom = side === "bottom";
  const panelRef = useRef<HTMLElement>(null);
  const stored = useStored(storageKey, (raw) => (isFiniteNumber(raw) && raw > 0 ? clamp(raw, min, max) : initial));
  const [draggedSize, setDraggedSize] = useState<number | null>(null);
  const size = draggedSize ?? stored;
  /** How much bigger the panel is than the pointer says, so that it does not jump when the drag starts. */
  const grabOffset = useRef(0);

  const fit = (value: number) => clamp(value, min, Math.max(min, Math.min(max, (isBottom ? window.innerHeight : window.innerWidth) - RESERVED)));
  const sizeAt = ({ clientX, clientY }: { readonly clientX: number; readonly clientY: number }) => {
    const { left = 0, right = 0, bottom = 0 } = panelRef.current?.getBoundingClientRect() ?? {};
    if (isBottom) return bottom - clientY;
    return side === "left" ? clientX - left : right - clientX;
  };
  const currentSize = () => panelRef.current?.getBoundingClientRect()[isBottom ? "height" : "width"] ?? initial;
  const stopDragging = () => {
    if (draggedSize === null) return;
    writeStored(storageKey, draggedSize);
    setDraggedSize(null);
  };

  return (
    <aside
      ref={panelRef}
      aria-label={label}
      className={cn("group/panel relative flex min-h-0 shrink-0 flex-col border-line", BORDERS[side], className)}
      // Before the stored width is known, the script in app/layout.tsx may already have set the variable.
      style={
        collapsed
          ? undefined
          : isBottom
            ? { height: size ?? initial, maxHeight: maxSize }
            : { width: size ?? `var(--panel-width, ${initial}px)`, maxWidth: maxSize }
      }
      {...rest}
    >
      {children}
      <div
        hidden={collapsed}
        role="separator"
        tabIndex={0}
        aria-orientation={isBottom ? "horizontal" : "vertical"}
        aria-label={`Resize ${label.toLowerCase()}`}
        aria-valuenow={Math.round(size ?? initial)}
        aria-valuemin={min}
        aria-valuemax={max}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          grabOffset.current = currentSize() - sizeAt(e);
          setDraggedSize(currentSize());
        }}
        onPointerMove={(e) => {
          if (draggedSize !== null) setDraggedSize(fit(sizeAt(e) + grabOffset.current));
        }}
        onLostPointerCapture={stopDragging}
        onDoubleClick={() => writeStored(storageKey, initial)}
        onKeyDown={(e) => {
          const [bigger, smaller] = ARROWS[side];
          if (![bigger, smaller, "Home"].includes(e.key)) return;
          e.preventDefault();
          writeStored(storageKey, fit(e.key === "Home" ? initial : currentSize() + (e.key === bigger ? KEYBOARD_STEP : -KEYBOARD_STEP)));
        }}
        className={cn(
          // Easier to grab from the main area. Inside the panel it would cover the scrollbar.
          "group absolute z-10 touch-none select-none focus-visible:outline-none",
          isBottom ? "inset-x-0 -top-2.25 h-3 cursor-row-resize" : "inset-y-0 w-3 cursor-col-resize",
          side === "left" && "-right-2.25",
          side === "right" && "-left-2.25",
        )}
      >
        <div
          className={cn(
            "absolute",
            isBottom ? "inset-x-0 top-2 h-px" : "inset-y-0 w-px",
            side === "left" && "right-2",
            side === "right" && "left-2",
            draggedSize === null ? "bg-transparent group-hover:bg-accent group-focus-visible:bg-accent" : "bg-accent",
          )}
        />
      </div>
    </aside>
  );
}
