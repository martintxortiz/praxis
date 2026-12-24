"use client";

import { Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { useLocalStorage } from "@/lib/client-prefs";
import { cn } from "@/lib/cn";
import type { SidebarTab } from "@/lib/nodes";
import {
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_RESERVED_WIDTH,
  SIDEBAR_WIDTH_KEY,
  clampSidebarWidth,
  resolveSidebarWidth,
  sidebarWidthFromKey,
} from "@/lib/preferences";
import { SIDEBAR_TABS } from "./config";
import { useActiveTab, useDashboard } from "./dashboard-provider";

function SidebarPanels({ panels }: { panels: Record<SidebarTab, ReactNode> }) {
  const activeTab = useActiveTab();
  return SIDEBAR_TABS.map(({ id, label }) => {
    const active = activeTab === id;
    return (
      <div
        key={id}
        role="region"
        aria-label={label}
        hidden={!active}
        className={active ? "flex min-h-0 flex-1 flex-col" : "hidden"}
      >
        {panels[id]}
      </div>
    );
  });
}

export function DashboardSidebar({ panels }: { panels: Record<SidebarTab, ReactNode> }) {
  const { sidebarOpen } = useDashboard();
  const asideRef = useRef<HTMLElement>(null);
  const dragWidthRef = useRef<number | null>(null);
  const [savedWidth, writeSavedWidth] = useLocalStorage<number>(
    SIDEBAR_WIDTH_KEY,
    SIDEBAR_DEFAULT_WIDTH,
  );
  const [dragWidth, setDragWidth] = useState<number | null>(null);

  const resolvedSaved = resolveSidebarWidth(savedWidth);
  useEffect(() => {
    document.documentElement.style.setProperty("--sidebar-width", `${resolvedSaved}px`);
  }, [resolvedSaved]);

  const width = dragWidth ?? resolvedSaved;
  const currentWidth = () => asideRef.current?.getBoundingClientRect().width ?? width;

  const saveWidth = (next: number) => {
    const clamped = clampSidebarWidth(next);
    document.documentElement.style.setProperty("--sidebar-width", `${clamped}px`);
    writeSavedWidth(clamped);
  };

  const stopResize = () => {
    const finalWidth = dragWidthRef.current;
    if (finalWidth === null) return;
    dragWidthRef.current = null;
    setDragWidth(null);
    saveWidth(finalWidth);
  };

  return (
    <aside
      ref={asideRef}
      data-dashboard-sidebar=""
      aria-label="Sidebar"
      hidden={!sidebarOpen}
      aria-hidden={!sidebarOpen || undefined}
      className={cn(
        "group/sidebar relative flex min-h-0 shrink-0 flex-col border-r border-line",
        !sidebarOpen && "hidden",
      )}
      style={{
        width:
          dragWidth !== null
            ? `${dragWidth}px`
            : `var(--sidebar-width, ${SIDEBAR_DEFAULT_WIDTH}px)`,
        maxWidth: `calc(100% - ${SIDEBAR_RESERVED_WIDTH}px)`,
      }}
    >
      <Suspense fallback={null}>
        <SidebarPanels panels={panels} />
      </Suspense>

      <div
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label="Resize sidebar"
        aria-valuenow={width}
        aria-valuemin={SIDEBAR_MIN_WIDTH}
        aria-valuemax={SIDEBAR_MAX_WIDTH}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          const start = currentWidth();
          dragWidthRef.current = start;
          setDragWidth(start);
        }}
        onPointerMove={(e) => {
          if (dragWidthRef.current === null) return;
          const left = asideRef.current?.getBoundingClientRect().left ?? 0;
          const next = clampSidebarWidth(e.clientX - left, window.innerWidth);
          dragWidthRef.current = next;
          setDragWidth(next);
        }}
        onPointerUp={stopResize}
        onLostPointerCapture={stopResize}
        onDoubleClick={() => saveWidth(SIDEBAR_DEFAULT_WIDTH)}
        onKeyDown={(e) => {
          const next = sidebarWidthFromKey(e.key, currentWidth(), window.innerWidth);
          if (next !== null) {
            e.preventDefault();
            saveWidth(next);
          }
        }}
        className="group absolute top-0 bottom-0 -right-0.75 z-10 w-1.5 cursor-col-resize select-none focus-visible:outline-none"
      >
        <div
          className={cn(
            "absolute top-0 bottom-0 right-0.5 w-px",
            dragWidth !== null
              ? "bg-accent"
              : "bg-transparent group-hover:bg-accent group-focus-visible:bg-accent",
          )}
        />
      </div>
    </aside>
  );
}
