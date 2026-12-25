"use client";

import dynamic from "next/dynamic";
import type { ComponentType } from "react";
import { PageFrame } from "@/components/page-frame";
import { Loading } from "@/components/ui/loading";
import type { LeafType, StoredNode } from "@/features/nodes/node";

export const LoadingWorkspace = () => (
  <PageFrame>
    <Loading label="Loading workspace" />
  </PageFrame>
);

/** Loaded when first needed, and only in the browser: both draw with things the server does not have. */
const SchematicWorkspace = dynamic(() => import("@/features/schematic/schematic-workspace").then((m) => m.SchematicWorkspace), {
  ssr: false,
  loading: LoadingWorkspace,
});
const GridWorkspace = dynamic<{ node: StoredNode }>(() => import("@/features/grid/grid-workspace").then((m) => m.GridWorkspace), {
  ssr: false,
  loading: LoadingWorkspace,
});

/** The page of each type of workspace. A new type needs an entry here, and one in `features/nodes/node.ts`. */
const VIEWS: Record<LeafType<"Workspaces">, ComponentType<{ node: StoredNode }>> = {
  SCHEMATIC: SchematicWorkspace,
  GRID: GridWorkspace,
  TABLE: () => <PageFrame />, // TODO: tables do not have a page yet.
};

export function WorkspaceView({ node }: { node: StoredNode }) {
  const View = Object.hasOwn(VIEWS, node.type) ? VIEWS[node.type as keyof typeof VIEWS] : PageFrame;
  return <View node={node} />;
}
