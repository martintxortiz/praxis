import { untrack } from "solid-js";
import { showToast } from "@/components/ui/toast";
import type { StoredNode } from "@/features/nodes/node";
import { CanvasView } from "./canvas/canvas-view";
import { SchematicCanvas } from "./canvas/schematic-canvas";
import { SchematicEditor } from "./editing/editor";
import { EditorFrame } from "./editor-frame";
import { saveWorkspace } from "./save";
import { sendFromSchematic } from "./send-command";

/**
 * Schematics opened since the page was loaded, so that recent changes, the undo history and the zoom are still there
 * when the user returns to one.
 */
const opened = new Map<string, CanvasView>();

function openSchematic(node: StoredNode): CanvasView {
  const view =
    opened.get(node.id) ??
    new CanvasView(new SchematicEditor(node, (content, version) => saveWorkspace(node.id, content, version), showToast), sendFromSchematic);
  opened.set(node.id, view);
  return view;
}

/** Shows one schematic. Newer versions of the node come in through `props.node`. */
export function SchematicWorkspace(props: { node: StoredNode }) {
  const view = untrack(() => openSchematic(props.node));
  return (
    <EditorFrame node={props.node} view={view}>
      <SchematicCanvas view={view} />
    </EditorFrame>
  );
}
