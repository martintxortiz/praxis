import type { JSX } from "@solidjs/web";
import { createEffect, Show, untrack } from "solid-js";
import { PageFrame } from "@/components/page-frame";
import { IconButton } from "@/components/ui/icon-button";
import { EditIcon } from "@/components/ui/icons";
import { channelUnits } from "@/features/channels/units";
import { channelKey, type StoredNode } from "@/features/nodes/node";
import { nodesOf } from "@/features/nodes/nodes";
import type { SchematicEditor } from "./editing/editor";
import { editorState } from "./editor-state";
import type { EditorView } from "./editor-view";
import { SidePanel } from "./panels/side-panel";

const editors = new Set<SchematicEditor>();

window.addEventListener("beforeunload", (e) => {
  if ([...editors].some((editor) => editor.hasUnsavedChanges)) e.preventDefault();
});

export function EditorFrame(props: { node: StoredNode; view: EditorView; children: JSX.Element }) {
  const view = untrack(() => props.view);
  const { editor } = view;
  const isEditing = editorState(editor, (state) => state.isEditing);
  editors.add(editor);
  createEffect(
    () => props.node,
    (node) => editor.receive(node),
  );
  createEffect(
    () => nodesOf("Channels"),
    (channels) => {
      channelUnits.set(new Map(channels.map((channel) => [channelKey(channel), channel.unit])));
      view.refresh();
    },
  );

  return (
    <PageFrame
      sidePanel={
        <Show when={isEditing()}>
          <SidePanel view={view} />
        </Show>
      }
      railButtons={
        <IconButton
          icon={EditIcon}
          label="Edit mode"
          active={isEditing()}
          activeClass="bg-accent text-white hover:brightness-110"
          onClick={() => editor.toggleEditing()}
        />
      }
    >
      {props.children}
    </PageFrame>
  );
}
