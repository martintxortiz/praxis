"use client";

import { Edit } from "@carbon/icons-react";
import { Suspense, useEffect, useState } from "react";
import { PageFrame } from "@/components/page-frame";
import { IconButton } from "@/components/ui/icon-button";
import { showToast } from "@/components/ui/toast";
import { channelUnits } from "@/features/channels/units";
import { channelKey, type StoredNode } from "@/features/nodes/node";
import { useNodes } from "@/features/nodes/nodes-context";
import { CanvasView } from "./canvas/canvas-view";
import { SchematicCanvas } from "./canvas/schematic-canvas";
import { SchematicEditor } from "./editing/editor";
import { SidePanel } from "./panels/side-panel";
import { saveSchematic } from "./save";
import { sendFromSchematic } from "./send-command";
import { useEditorState } from "./use-editor-state";

/**
 * Schematics opened since the page was loaded. Next.js can show an earlier version of a page when the user returns to it.
 * Keeping the editors means that recent changes, the undo history and the zoom are still there.
 */
const opened = new Map<string, CanvasView>();

function openSchematic(node: StoredNode): CanvasView {
  const view =
    opened.get(node.id) ?? new CanvasView(new SchematicEditor(node, (content, version) => saveSchematic(node.id, content, version), showToast), sendFromSchematic);
  opened.set(node.id, view);
  return view;
}

/** Makes the browser ask before it closes the page while a change is not saved yet. */
function keepUnsaved(e: BeforeUnloadEvent) {
  if ([...opened.values()].some(({ editor }) => editor.hasUnsavedChanges)) e.preventDefault();
}

export function SchematicWorkspace({ node }: { node: StoredNode }) {
  const [view] = useState(() => openSchematic(node));
  const { editor } = view;
  const isEditing = useEditorState(editor, (state) => state.isEditing);
  useEffect(() => editor.receive(node), [editor, node]);
  // Never removed, because a failed save also counts after going to another page. Adding the same function again does nothing.
  useEffect(() => window.addEventListener("beforeunload", keepUnsaved), []);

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
      <SchematicCanvas view={view} />
      <Suspense>
        <ChannelUnits view={view} />
      </Suspense>
    </PageFrame>
  );
}

/** Hands the units of the channels to the canvas. Renders nothing, so that the schematic does not wait for the channels. */
function ChannelUnits({ view }: { view: CanvasView }) {
  const channels = useNodes("Channels");
  useEffect(() => {
    channelUnits.set(new Map(channels.map((channel) => [channelKey(channel), channel.unit])));
    view.refresh();
  }, [channels, view]);
  return null;
}
