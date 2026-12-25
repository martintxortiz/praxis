"use client";

import { Suspense, useRef, type ReactNode } from "react";
import { PanelResizeHandle, useResizablePanel } from "@/components/ui/resize-handle";
import { cn } from "@/lib/cn";
import type { SidebarTab } from "@/lib/nodes";
import {
  SIDEBAR_RESERVED_WIDTH,
  SIDEBAR_WIDTH_KEY,
  SIDEBAR_WIDTH_SPEC,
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
  const { width, dragWidth, setDragWidth, saveWidth } = useResizablePanel(
    SIDEBAR_WIDTH_KEY,
    SIDEBAR_WIDTH_SPEC,
    "--sidebar-width",
  );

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
            : `var(--sidebar-width, ${SIDEBAR_WIDTH_SPEC.defaultWidth}px)`,
        maxWidth: `calc(100% - ${SIDEBAR_RESERVED_WIDTH}px)`,
      }}
    >
      <Suspense fallback={null}>
        <SidebarPanels panels={panels} />
      </Suspense>

      <PanelResizeHandle
        asideRef={asideRef}
        spec={SIDEBAR_WIDTH_SPEC}
        width={width}
        label="Resize sidebar"
        onSaveWidth={saveWidth}
        onDragWidthChange={setDragWidth}
      />
    </aside>
  );
}
