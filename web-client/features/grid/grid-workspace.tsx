import { untrack } from "solid-js";
import { showToast } from "@/components/ui/toast";
import type { StoredNode } from "@/features/nodes/node";
import { SchematicEditor } from "@/features/schematic/editing/editor";
import { EditorFrame } from "@/features/schematic/editor-frame";
import { saveWorkspace } from "@/features/schematic/save";
import { GridTiles } from "./grid-tiles";
import { GridView } from "./grid-view";

const opened = new Map<string, GridView>();

function openGrid(node: StoredNode): GridView {
  const view =
    opened.get(node.id) ?? new GridView(new SchematicEditor(node, (content, version) => saveWorkspace(node.id, content, version), showToast, "grid"));
  opened.set(node.id, view);
  return view;
}

export function GridWorkspace(props: { node: StoredNode }) {
  const view = untrack(() => openGrid(props.node));
  return (
    <EditorFrame node={props.node} view={view}>
      <GridTiles view={view} />
    </EditorFrame>
  );
}
