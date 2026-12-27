"use client";

import { useState } from "react";
import { showToast } from "@/components/ui/toast";
import type { StoredNode } from "@/features/nodes/node";
import { CanvasView } from "./canvas/canvas-view";
import { SchematicCanvas } from "./canvas/schematic-canvas";
import { SchematicEditor } from "./editing/editor";
import { EditorFrame } from "./editor-frame";
import { saveWorkspace } from "./save";
import { sendFromSchematic } from "./send-command";

/**
 * Schematics opened since the page was loaded. Next.js can show an earlier version of a page when the user returns to it.
 * Keeping the editors means that recent changes, the undo history and the zoom are still there.
 */
const opened = new Map<string, CanvasView>();

function openSchematic(node: StoredNode): CanvasView {
  const view =
    opened.get(node.id) ??
    new CanvasView(new SchematicEditor(node, (content, version) => saveWorkspace(node.id, content, version), showToast), sendFromSchematic);
  opened.set(node.id, view);
  return view;
}

export function SchematicWorkspace({ node }: { node: StoredNode }) {
  const [view] = useState(() => openSchematic(node));
  return (
    <EditorFrame node={node} view={view}>
      <SchematicCanvas view={view} />
    </EditorFrame>
  );
}
