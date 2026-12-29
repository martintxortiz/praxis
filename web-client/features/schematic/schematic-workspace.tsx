import { ContextMenu } from "@kobalte/core/context-menu";
import { Show, untrack } from "solid-js";
import { Icon } from "@/components/ui/icon";
import { CheckmarkIcon, GridIcon, ZoomAreaIcon, ZoomFitIcon, ZoomResetIcon } from "@/components/ui/icons";
import { formatShortcut, MenuItem, MenuSeparator } from "@/components/ui/menu";
import { POPUP_ICON, POPUP_ITEM } from "@/components/ui/styles";
import type { StoredNode } from "@/features/nodes/node";
import { follow } from "@/lib/follow";
import { CanvasView } from "./canvas/canvas-view";
import { SchematicCanvas } from "./canvas/schematic-canvas";
import { EditorFrame } from "./editor-frame";
import { editorState } from "./editor-state";
import { snapToGrid } from "./model/steps";
import { createWorkspaceEditor } from "./save";

const opened = new Map<string, CanvasView>();

function openSchematic(node: StoredNode): CanvasView {
  const view = opened.get(node.id) ?? new CanvasView(createWorkspaceEditor(node));
  opened.set(node.id, view);
  return view;
}

function SchematicMenuItems(props: { view: CanvasView }) {
  const view = untrack(() => props.view);
  const isEditing = editorState(view.editor, (state) => state.isEditing);
  const hasSelection = editorState(view.editor, (state) => state.selectedIds.size > 0);
  const hasWidgets = editorState(view.editor, (state) => state.document.widgets.length > 0);
  const isSnapping = follow(snapToGrid.subscribe, snapToGrid.isOn);
  return (
    <>
      <MenuItem icon={ZoomFitIcon} label="Fit everything" shortcut={formatShortcut("Shift+1")} onSelect={() => view.zoomToFit("all")} />
      <MenuItem
        icon={ZoomAreaIcon}
        label="Fit the selection"
        shortcut={formatShortcut("Shift+2")}
        disabled={!hasSelection()}
        onSelect={() => view.zoomToFit("selection")}
      />
      <MenuItem icon={ZoomResetIcon} label="Zoom to 100%" shortcut={formatShortcut("Ctrl+0")} onSelect={() => view.resetZoom()} />
      <MenuSeparator />
      <ContextMenu.CheckboxItem checked={isSnapping()} onChange={() => snapToGrid.toggle()} class={POPUP_ITEM}>
        <span class="flex size-4 shrink-0 items-center justify-center">
          <ContextMenu.ItemIndicator>
            <Icon icon={CheckmarkIcon} class={POPUP_ICON} />
          </ContextMenu.ItemIndicator>
        </span>
        <span class="whitespace-nowrap">Snap to grid</span>
        <kbd class="ml-auto shrink-0 pl-6 font-sans text-xs text-neutral-400 group-data-[highlighted]:text-neutral-300">G</kbd>
      </ContextMenu.CheckboxItem>
      <Show when={isEditing()}>
        <MenuItem
          icon={GridIcon}
          label={hasSelection() ? "Align selection to grid" : "Align everything to grid"}
          disabled={!hasWidgets()}
          onSelect={() => view.editor.alignToGrid()}
        />
      </Show>
      <MenuSeparator />
    </>
  );
}

export function SchematicWorkspace(props: { node: StoredNode }) {
  const view = untrack(() => openSchematic(props.node));
  return (
    <EditorFrame node={props.node} view={view} menuItems={<SchematicMenuItems view={view} />}>
      <SchematicCanvas view={view} />
    </EditorFrame>
  );
}
