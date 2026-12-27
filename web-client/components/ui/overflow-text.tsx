"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { OVERFLOW_DELAY_MS, overflowAnimation } from "./marquee";

/** Ancestors that act as the hovered row or control around truncated text. */
const TRIGGER_SELECTOR = "button, a, [role='option'], [role='treeitem'], [role='menuitem']";

/**
 * Single-line text that truncates with an ellipsis when narrow, and slides back and forth while hovered
 * so the full name can be read.
 */
export function OverflowText({ children, className }: { children: ReactNode; className?: string }) {
  const boxRef = useRef<HTMLSpanElement>(null);
  const trackRef = useRef<HTMLSpanElement>(null);
  const [isScrolling, setIsScrolling] = useState(false);

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const trigger = box.closest<HTMLElement>(TRIGGER_SELECTOR) ?? box;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const activate = () => {
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      if (overflowAnimation(box.scrollWidth, box.clientWidth)) setIsScrolling(true);
    };

    const start = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      clearTimeout(timer);
      timer = setTimeout(activate, OVERFLOW_DELAY_MS);
    };

    const stop = () => {
      clearTimeout(timer);
      setIsScrolling(false);
    };

    trigger.addEventListener("pointerenter", start);
    trigger.addEventListener("pointerleave", stop);
    trigger.addEventListener("pointercancel", stop);
    trigger.addEventListener("dragstart", stop);
    return () => {
      clearTimeout(timer);
      trigger.removeEventListener("pointerenter", start);
      trigger.removeEventListener("pointerleave", stop);
      trigger.removeEventListener("pointercancel", stop);
      trigger.removeEventListener("dragstart", stop);
    };
  }, []);

  useEffect(() => {
    if (!isScrolling) return;
    const box = boxRef.current;
    const track = trackRef.current;
    if (!box || !track || typeof track.animate !== "function") return;

    let animation: Animation | null = null;
    let activeShift = -1;

    const sync = () => {
      const next = overflowAnimation(track.offsetWidth, box.clientWidth);
      if (!next) {
        animation?.cancel();
        animation = null;
        activeShift = -1;
        setIsScrolling(false);
        return;
      }
      if (next.shift === activeShift) return;
      animation?.cancel();
      activeShift = next.shift;
      animation = track.animate([...next.keyframes], { duration: next.duration, iterations: Infinity });
    };

    sync();

    if (typeof ResizeObserver === "undefined") return () => animation?.cancel();
    const observer = new ResizeObserver(sync);
    observer.observe(box);
    observer.observe(track);
    return () => {
      observer.disconnect();
      animation?.cancel();
    };
  }, [isScrolling]);

  return (
    <span ref={boxRef} className={cn("block min-w-0 overflow-hidden whitespace-nowrap", !isScrolling && "text-ellipsis", className)}>
      {isScrolling ? (
        <span ref={trackRef} className="block w-max">
          {children}
        </span>
      ) : (
        children
      )}
    </span>
  );
}
