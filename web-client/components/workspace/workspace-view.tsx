"use client";

import dynamic from "next/dynamic";
import type { WorkspaceLeafNode } from "@/lib/nodes";
import type { SchematicConnection, SchematicWidget } from "@/lib/schematic";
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
 * Canvas and Dockview are loaded client-only (`ssr: false`) to avoid
 * server-side DOM/canvas dependencies and keep workspace bundles split.
 */
export function WorkspaceView({
  workspace,
  initialWidgets,
  initialConnections,
}: {
  workspace: WorkspaceLeafNode;
  initialWidgets?: SchematicWidget[];
  initialConnections?: SchematicConnection[];
}) {
  switch (workspace.type) {
    case "SCHEMATIC":
      return (
        <SchematicCanvas
          workspace={workspace}
          initialWidgets={initialWidgets ?? []}
          initialConnections={initialConnections ?? []}
        />
      );
    case "GRID":
      return <GridLayout workspace={workspace} />;
    case "TABLE":
      return null;
  }
}
