"use client";

import "dockview-react/dist/styles/dockview.css";
import { DockviewReact, themeDark, type DockviewTheme, type IDockviewPanelProps } from "dockview-react";
import type { FunctionComponent } from "react";
import { PageFrame } from "@/components/page-frame";

const THEME: DockviewTheme = { ...themeDark, name: "praxis", className: "dockview-theme-dark dockview-theme-praxis" };

/** The kinds of panel that can be docked. TODO: there are none yet. */
const PANELS: Record<string, FunctionComponent<IDockviewPanelProps>> = {};

const Watermark = () => (
  <div className="flex h-full w-full items-center justify-center font-mono text-[13px] tracking-[2px] text-neutral-400 select-none">DOCKVIEW</div>
);

/** Workspace made of dockable panels. */
export const GridWorkspace = () => (
  <PageFrame>
    <div className="relative flex min-h-0 flex-1 overflow-hidden">
      <DockviewReact theme={THEME} components={PANELS} watermarkComponent={Watermark} onReady={() => {}} />
    </div>
  </PageFrame>
);
