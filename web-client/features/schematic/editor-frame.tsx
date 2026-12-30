import type { JSX } from "@solidjs/web";
import { createEffect, onCleanup, Show, untrack } from "solid-js";
import { closeSidePanel, PageFrame, RightPanel } from "@/components/page-frame";
import { createDialog } from "@/components/ui/dialog";
import { IconButton } from "@/components/ui/icon-button";
import { EditIcon, TimelineIcon } from "@/components/ui/icons";
import { CommandDialog } from "@/features/channels/command-dialog";
import { sendCommand } from "@/features/channels/commands";
import { commandDevices, readbackKey, type Node, type StoredNode } from "@/features/nodes/node";
import { nodesOf } from "@/features/nodes/nodes";
import { timeline } from "@/features/timeline/timeline";
import { TimelineBar } from "@/features/timeline/timeline-bar";
import { createStored } from "@/lib/follow";
import { writeStored } from "@/lib/storage";
import type { SchematicEditor } from "./editing/editor";
import { editorState } from "./editor-state";
import type { EditorView } from "./editor-view";
import { AssetsPanel } from "./panels/assets-panel";
import { PropertiesPanel } from "./panels/properties-panel";
import { sendFromSchematic } from "./send-command";
import { isZoomable } from "./widgets/chart-time";

const TIMELINE_KEY = "praxis:timeline-open";
const editors = new Set<SchematicEditor>();

window.addEventListener("beforeunload", (e) => {
  if ([...editors].some((editor) => editor.hasUnsavedChanges)) e.preventDefault();
});

export function EditorFrame(props: { node: StoredNode; view: EditorView; menuItems?: JSX.Element; children: JSX.Element }) {
  const view = untrack(() => props.view);
  const { editor } = view;
  const [dialog, chooseDevice] = createDialog<{ command: Node; value: boolean }>();
  const workspaceId = untrack(() => props.node.id);
  view.send = (request) => {
    const command = nodesOf("Channels").find((node) => node.type === "COMMAND" && node.key === request.command);
    const devices = command ? commandDevices(command, nodesOf("Devices")) : [];
    if (command && devices.length > 1 && request.value !== null && timeline.isLive) {
      chooseDevice({ command, value: request.value });
      return;
    }
    void sendFromSchematic(request, (key, value) => sendCommand(key, value, { devices: devices.map((device) => device.value), workspaceId }));
  };
  onCleanup(() => { view.send = undefined; });
  const isEditing = editorState(editor, (state) => state.isEditing);
  const isPropertiesOpen = editorState(editor, (state) => state.isPropertiesOpen);
  const charts = editorState(editor, ({ document }) =>
    document.widgets.flatMap((widget) => (widget.kind === "chart" && isZoomable(widget) ? [widget.timeRange * 1000] : [])),
  );
  const isTimelineOpen = createStored(TIMELINE_KEY, (raw) => raw !== false);
  createEffect(isTimelineOpen, (isOpen) => {
    if (!isOpen) timeline.goLive();
  });
  editors.add(editor);
  onCleanup(() => editors.delete(editor));
  createEffect(
    () => props.node,
    (node) => editor.receive(node),
  );
  createEffect(
    () => nodesOf("Channels"),
    () => view.refresh(),
  );
  let lastEditing = editor.getState().isEditing;
  let lastSelected = editor.getState().selectedIds;
  onCleanup(
    editor.subscribe(() => {
      const { isEditing: nextEditing, selectedIds: nextSelected } = editor.getState();
      if (nextEditing && (nextEditing !== lastEditing || nextSelected !== lastSelected)) closeSidePanel();
      lastEditing = nextEditing;
      lastSelected = nextSelected;
    }),
  );

  return (
    <PageFrame
      menuItems={props.menuItems}
      sidePanel={
        <Show when={isEditing()}>
          <RightPanel label={isPropertiesOpen() ? "Properties panel" : "Assets panel"} onClose={() => editor.setEditing(false)}>
            <Show when={isPropertiesOpen()} fallback={<AssetsPanel view={view} />}>
              <PropertiesPanel editor={editor} />
            </Show>
          </RightPanel>
        </Show>
      }
      railButtons={
        <>
          <IconButton
            icon={EditIcon}
            label="Edit mode"
            title="Edit mode (E)"
            active={isEditing()}
            activeClass="bg-accent text-white hover:brightness-110"
            onClick={() => editor.toggleEditing()}
          />
          <IconButton
            icon={TimelineIcon}
            label="Timeline"
            title={isTimelineOpen() ? "Hide timeline" : "Show timeline"}
            class="mt-auto [anchor-name:--timeline-toggle]"
            active={isTimelineOpen()}
            onClick={() => writeStored(TIMELINE_KEY, !isTimelineOpen())}
          />
        </>
      }
    >
      {props.children}
      <Show when={dialog()} keyed>
        {({ content, isOpen, close }) => (
          <CommandDialog
            isOpen={isOpen()}
            onClose={close}
            workspaceId={workspaceId}
            commandKey={content.command.key}
            dataType="bool"
            initialValue={content.value}
            devices={commandDevices(content.command, nodesOf("Devices"))}
            stateKey={readbackKey(nodesOf("Channels"), content.command)}
          />
        )}
      </Show>
      <Show when={isTimelineOpen()}>
        <TimelineBar charts={charts()} />
      </Show>
    </PageFrame>
  );
}
