"use client";

import dynamic from "next/dynamic";
import type { WorkspaceLeafNode } from "@/lib/nodes";
import { WorkspaceLoading } from "./workspace-loading";

const SchematicCanvas = dynamic(
  () => import("./schematic-canvas").then((mod) => mod.SchematicCanvas),
  { ssr: false, loading: () => <WorkspaceLoading /> },
);

const GridLayout = dynamic(
  () => import("./grid-layout").then((mod) => mod.GridLayout),
  { ssr: false, loading: () => <WorkspaceLoading /> },
);

/**
 * Dispatches a workspace node to its type-specific renderer.
 * Both Konva and Dockview are loaded client-only (`ssr: false`) to avoid
 * server-side DOM/canvas dependencies and keep workspace bundles split.
 */
export function WorkspaceView({ workspace }: { workspace: WorkspaceLeafNode }) {
  switch (workspace.type) {
    case "SCHEMATIC":
      return <SchematicCanvas workspace={workspace} />;
    case "GRID":
      return <GridLayout workspace={workspace} />;
    case "TABLE":
      return null;
  }
}
