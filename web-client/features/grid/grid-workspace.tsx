import { untrack } from "solid-js";
import type { StoredNode } from "@/features/nodes/node";
import { EditorFrame } from "@/features/schematic/editor-frame";
import { createWorkspaceEditor } from "@/features/schematic/save";
import { GridTiles } from "./grid-tiles";
import { GridView } from "./grid-view";

const opened = new Map<string, GridView>();

function openGrid(node: StoredNode): GridView {
  const view = opened.get(node.id) ?? new GridView(createWorkspaceEditor(node, "grid"));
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
