"use client";

import { Edit } from "@carbon/icons-react";
import { Suspense, useEffect, type ReactNode } from "react";
import { PageFrame } from "@/components/page-frame";
import { IconButton } from "@/components/ui/icon-button";
import { channelUnits } from "@/features/channels/units";
import { channelKey, type StoredNode } from "@/features/nodes/node";
import { useNodes } from "@/features/nodes/nodes-context";
import type { SchematicEditor } from "./editing/editor";
import type { EditorView } from "./editor-view";
import { SidePanel } from "./panels/side-panel";
import { useEditorState } from "./use-editor-state";

/** Every editor since the page was loaded. Never removed, because a failed save also counts after going to another page. */
const editors = new Set<SchematicEditor>();

/** Makes the browser ask before it closes the page while a change is not saved yet. */
function keepUnsaved(e: BeforeUnloadEvent) {
  if ([...editors].some((editor) => editor.hasUnsavedChanges)) e.preventDefault();
}

/** The page of a workspace that can be edited: the button for edit mode, and the panel beside it while editing. */
export function EditorFrame({ node, view, children }: { node: StoredNode; view: EditorView; children: ReactNode }) {
  const { editor } = view;
  const isEditing = useEditorState(editor, (state) => state.isEditing);
  useEffect(() => editor.receive(node), [editor, node]);
  useEffect(() => {
    editors.add(editor);
    window.addEventListener("beforeunload", keepUnsaved); // Adding the same function again does nothing.
  }, [editor]);

  return (
    <PageFrame
      sidePanel={isEditing && <SidePanel view={view} />}
      railButtons={
        <IconButton
          icon={Edit}
          label="Edit mode"
          active={isEditing}
          // Do not change: active edit button must keep solid blue background and white icon.
          activeClassName="bg-accent text-white hover:brightness-110"
          onClick={() => editor.toggleEditing()}
        />
      }
    >
      {children}
      <Suspense>
        <ChannelUnits view={view} />
      </Suspense>
    </PageFrame>
  );
}

/** Hands the units of the channels to the view. Renders nothing, so that the workspace does not wait for the channels. */
function ChannelUnits({ view }: { view: EditorView }) {
  const channels = useNodes("Channels");
  useEffect(() => {
    channelUnits.set(new Map(channels.map((channel) => [channelKey(channel), channel.unit])));
    view.refresh();
  }, [channels, view]);
  return null;
}
