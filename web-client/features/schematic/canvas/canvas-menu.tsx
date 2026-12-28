import type { JSX } from "@solidjs/web";
import { For, Show, untrack } from "solid-js";
import {
  ArrowsHorizontalIcon,
  BringForwardIcon,
  BringToFrontIcon,
  CopyIcon,
  CutIcon,
  EditIcon,
  PasteIcon,
  RedoIcon,
  ResetIcon,
  SendBackwardIcon,
  SendToBackIcon,
  TrashCanIcon,
  UndoIcon,
} from "@/components/ui/icons";
import { MenuItem, MenuPopup, MenuSeparator, isMac } from "@/components/ui/menu";
import type { SchematicEditor } from "../editing/editor";
import type { CanvasView } from "./canvas-view";

const STACKING = [
  { move: "front", icon: BringToFrontIcon, label: "Bring to front", windows: "Ctrl+Shift+]", mac: "⇧⌘]" },
  { move: "forward", icon: BringForwardIcon, label: "Bring forward", windows: "Ctrl+]", mac: "⌘]" },
  { move: "backward", icon: SendBackwardIcon, label: "Send backward", windows: "Ctrl+[", mac: "⌘[" },
  { move: "back", icon: SendToBackIcon, label: "Send to back", windows: "Ctrl+Shift+[", mac: "⇧⌘[" },
] as const;

const keys = (windows: string, mac: string) => (isMac() ? mac : windows);

/**
 * Context menu of schematics and grids. The shortcuts themselves are in `shortcuts.ts`.
 * It is created when it opens, and nothing else can be done while it is open, so it reads the state of the editor only once.
 */
export const EditMenu = (props: { editor: SchematicEditor; onPaste: () => void; children?: JSX.Element }) => (
  <MenuPopup class="min-w-50">
    <EditItems editor={props.editor} onPaste={props.onPaste}>
      {props.children}
    </EditItems>
  </MenuPopup>
);

function EditItems(props: { editor: SchematicEditor; onPaste: () => void; children?: JSX.Element }) {
  const editor = untrack(() => props.editor);
  const { isEditing, selectedIds } = editor.getState();
  const hasWidgets = editor.selectedWidgets.length > 0;
  return (
    <Show when={isEditing} fallback={<MenuItem icon={EditIcon} label="Edit" onSelect={() => editor.setEditing(true)} />}>
      <MenuItem icon={CutIcon} label="Cut" shortcut={keys("Ctrl+X", "⌘X")} disabled={!hasWidgets} onSelect={() => editor.cutSelected()} />
      <MenuItem icon={CopyIcon} label="Copy" shortcut={keys("Ctrl+C", "⌘C")} disabled={!hasWidgets} onSelect={() => editor.copySelected()} />
      <MenuItem icon={PasteIcon} label="Paste" shortcut={keys("Ctrl+V", "⌘V")} onSelect={() => props.onPaste()} />
      <MenuItem
        icon={CopyIcon}
        label="Duplicate"
        shortcut={keys("Ctrl+D", "⌘D")}
        disabled={!hasWidgets}
        onSelect={() => editor.duplicateSelected()}
      />
      <MenuItem
        icon={TrashCanIcon}
        label="Delete"
        shortcut={keys("Del", "⌫")}
        disabled={selectedIds.size === 0}
        onSelect={() => editor.deleteSelected()}
      />
      {props.children}
      <MenuSeparator />
      <MenuItem icon={UndoIcon} label="Undo" shortcut={keys("Ctrl+Z", "⌘Z")} disabled={!editor.canUndo} onSelect={() => editor.undo()} />
      <MenuItem icon={RedoIcon} label="Redo" shortcut={keys("Ctrl+Y", "⇧⌘Z")} disabled={!editor.canRedo} onSelect={() => editor.redo()} />
    </Show>
  );
}

/** Context menu of the canvas, which also has what only makes sense on a canvas. */
export const CanvasMenu = (props: { view: CanvasView; onPaste: () => void }) => (
  <EditMenu editor={props.view.editor} onPaste={props.onPaste}>
    <CanvasItems editor={props.view.editor} />
  </EditMenu>
);

function CanvasItems(props: { editor: SchematicEditor }) {
  const editor = untrack(() => props.editor);
  const connections = editor.selectedConnections;
  const { canRaise, canLower } = editor.stacking;
  return (
    <>
      <Show when={connections.length > 0}>
        <MenuSeparator />
        <MenuItem icon={ArrowsHorizontalIcon} label="Reverse direction" onSelect={() => editor.reverseSelected()} />
        <Show when={connections.some((connection) => connection.waypoints)}>
          <MenuItem icon={ResetIcon} label="Reset path" onSelect={() => editor.resetSelectedPaths()} />
        </Show>
      </Show>
      <MenuSeparator />
      <For each={STACKING}>
        {({ move, icon, label, windows, mac }) => (
          <MenuItem
            icon={icon}
            label={label}
            shortcut={keys(windows, mac)}
            disabled={move === "front" || move === "forward" ? !canRaise : !canLower}
            onSelect={() => editor.reorderSelected(move)}
          />
        )}
      </For>
    </>
  );
}
