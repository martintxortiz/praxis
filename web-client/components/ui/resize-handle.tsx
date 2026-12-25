"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { useLocalStorage } from "@/lib/client-prefs";
import { cn } from "@/lib/cn";
import {
  clampPanelWidth,
  panelWidthFromKey,
  resolvePanelWidth,
  type PanelWidthSpec,
} from "@/lib/preferences";

export function useResizablePanel(
  storageKey: string,
  spec: PanelWidthSpec,
  cssVar?: string,
) {
  const [savedWidth, writeSavedWidth] = useLocalStorage<number>(storageKey, spec.defaultWidth);
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const resolvedSaved = resolvePanelWidth(savedWidth, spec);

  useEffect(() => {
    if (cssVar) document.documentElement.style.setProperty(cssVar, `${resolvedSaved}px`);
  }, [cssVar, resolvedSaved]);

  const saveWidth = (next: number) => {
    const clamped = clampPanelWidth(next, spec);
    if (cssVar) document.documentElement.style.setProperty(cssVar, `${clamped}px`);
    writeSavedWidth(clamped);
  };

  return {
    width: dragWidth ?? resolvedSaved,
    dragWidth,
    setDragWidth,
    saveWidth,
  };
}

export function PanelResizeHandle({
  asideRef,
  spec,
  width,
  label,
  onSaveWidth,
  onDragWidthChange,
}: {
  asideRef: RefObject<HTMLElement | null>;
  spec: PanelWidthSpec;
  width: number;
  label: string;
  onSaveWidth: (next: number) => void;
  onDragWidthChange: (next: number | null) => void;
}) {
  const dragWidthRef = useRef<number | null>(null);
  const [dragging, setDragging] = useState(false);

  const currentWidth = () => asideRef.current?.getBoundingClientRect().width ?? width;
  const stopResize = () => {
    const finalWidth = dragWidthRef.current;
    if (finalWidth === null) return;
    dragWidthRef.current = null;
    setDragging(false);
    onDragWidthChange(null);
    onSaveWidth(finalWidth);
  };

  const isRight = spec.side === "right";

  return (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={Math.round(width)}
      aria-valuemin={spec.minWidth}
      aria-valuemax={spec.maxWidth}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        const start = currentWidth();
        dragWidthRef.current = start;
        setDragging(true);
        onDragWidthChange(start);
      }}
      onPointerMove={(e) => {
        if (dragWidthRef.current === null) return;
        const rect = asideRef.current?.getBoundingClientRect();
        const raw = isRight ? (rect?.right ?? window.innerWidth) - e.clientX : e.clientX - (rect?.left ?? 0);
        const next = clampPanelWidth(raw, spec, window.innerWidth);
        dragWidthRef.current = next;
        onDragWidthChange(next);
      }}
      onPointerUp={stopResize}
      onLostPointerCapture={stopResize}
      onDoubleClick={() => onSaveWidth(spec.defaultWidth)}
      onKeyDown={(e) => {
        const next = panelWidthFromKey(e.key, currentWidth(), window.innerWidth, spec);
        if (next !== null) {
          e.preventDefault();
          onSaveWidth(next);
        }
      }}
      className={cn(
        "group absolute top-0 bottom-0 z-10 w-1.5 cursor-col-resize select-none focus-visible:outline-none",
        isRight ? "-left-0.75" : "-right-0.75",
      )}
    >
      <div
        className={cn(
          "absolute top-0 bottom-0 w-px",
          isRight ? "left-0.5" : "right-0.5",
          dragging ? "bg-accent" : "bg-transparent group-hover:bg-accent group-focus-visible:bg-accent",
        )}
      />
    </div>
  );
}
