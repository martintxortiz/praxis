"use client";

import { useState } from "react";
import { showToast } from "@/components/ui/toast";
import type { StoredNode } from "@/features/nodes/node";
import { SchematicEditor } from "@/features/schematic/editing/editor";
import { EditorFrame } from "@/features/schematic/editor-frame";
import { saveWorkspace } from "@/features/schematic/save";
import { GridTiles } from "./grid-tiles";
import { GridView } from "./grid-view";

/** Grids opened since the page was loaded, for the same reason as in `schematic-workspace.tsx`. */
const opened = new Map<string, GridView>();

function openGrid(node: StoredNode): GridView {
  const view =
    opened.get(node.id) ?? new GridView(new SchematicEditor(node, (content, version) => saveWorkspace(node.id, content, version), showToast, "grid"));
  opened.set(node.id, view);
  return view;
}

/** Workspace that is divided into tiles, mainly for charts. */
export function GridWorkspace({ node }: { node: StoredNode }) {
  const [view] = useState(() => openGrid(node));
  return (
    <EditorFrame node={node} view={view}>
      <GridTiles view={view} />
    </EditorFrame>
  );
}
