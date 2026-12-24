"use client";

import "dockview-react/dist/styles/dockview.css";

import {
  DockviewReact,
  themeDark,
  type DockviewTheme,
  type IDockviewPanelProps,
} from "dockview-react";
import type { FunctionComponent } from "react";
import type { WorkspaceLeafNode } from "@/lib/nodes";

const PRAXIS_DOCKVIEW_THEME: DockviewTheme = {
  ...themeDark,
  name: "praxis",
  className: "dockview-theme-dark dockview-theme-praxis",
};

/** Register dockable panel types here as grid widgets are added. */
const GRID_PANEL_COMPONENTS: Record<string, FunctionComponent<IDockviewPanelProps>> = {};

function GridWatermark() {
  return (
    <div className="flex h-full w-full items-center justify-center font-mono text-[13px] tracking-[2px] text-neutral-400 select-none">
      DOCKVIEW
    </div>
  );
}

export function GridLayout({ workspace }: { workspace: WorkspaceLeafNode }) {
  return (
    <div
      data-workspace-id={workspace.id}
      className="relative flex min-h-0 flex-1 overflow-hidden bg-surface"
    >
      <DockviewReact
        theme={PRAXIS_DOCKVIEW_THEME}
        components={GRID_PANEL_COMPONENTS}
        watermarkComponent={GridWatermark}
        onReady={() => {}}
      />
    </div>
  );
}
