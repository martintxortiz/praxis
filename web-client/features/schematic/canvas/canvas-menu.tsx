import type { JSX } from "@solidjs/web";
import { For, Show, untrack } from "solid-js";
import {
  BringForwardIcon,
  BringToFrontIcon,
  CopyIcon,
  CutIcon,
  EditIcon,
  FlipHorizontalIcon,
  FlipVerticalIcon,
  GridIcon,
  PasteIcon,
  RedoIcon,
  ResetIcon,
  RotateClockwiseIcon,
  SendBackwardIcon,
  SendToBackIcon,
  TrashCanIcon,
  UndoIcon,
} from "@/components/ui/icons";
import { formatShortcut, isMac, MenuItem, MenuPopup, MenuSeparator } from "@/components/ui/menu";
import { canTurn } from "../editing/arrange";
import type { SchematicEditor } from "../editing/editor";

const STACKING = [
  { move: "front", icon: BringToFrontIcon, label: "Bring to front", shortcut: "Ctrl+Shift+]" },
  { move: "forward", icon: BringForwardIcon, label: "Bring forward", shortcut: "Ctrl+]" },
  { move: "backward", icon: SendBackwardIcon, label: "Send backward", shortcut: "Ctrl+[" },
  { move: "back", icon: SendToBackIcon, label: "Send to back", shortcut: "Ctrl+Shift+[" },
] as const;

const TURNS = [
  { turn: "flipHorizontal", icon: FlipHorizontalIcon, label: "Flip horizontal", shortcut: "Shift+H" },
  { turn: "flipVertical", icon: FlipVerticalIcon, label: "Flip vertical", shortcut: "Shift+V" },
  { turn: "clockwise", icon: RotateClockwiseIcon, label: "Rotate 90° clockwise", shortcut: "R" },
] as const;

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
      <MenuItem icon={CutIcon} label="Cut" shortcut={formatShortcut("Ctrl+X")} disabled={!hasWidgets} onSelect={() => editor.cutSelected()} />
      <MenuItem icon={CopyIcon} label="Copy" shortcut={formatShortcut("Ctrl+C")} disabled={!hasWidgets} onSelect={() => editor.copySelected()} />
      <MenuItem icon={PasteIcon} label="Paste" shortcut={formatShortcut("Ctrl+V")} onSelect={() => props.onPaste()} />
      <MenuItem
        icon={CopyIcon}
        label="Duplicate"
        shortcut={formatShortcut("Ctrl+D")}
        disabled={!hasWidgets}
        onSelect={() => editor.duplicateSelected()}
      />
      <MenuItem
        icon={TrashCanIcon}
        label="Delete"
        shortcut={isMac() ? "⌫" : "Del"}
        disabled={selectedIds.size === 0}
        onSelect={() => editor.deleteSelected()}
      />
      {props.children}
      <MenuSeparator />
      <MenuItem icon={UndoIcon} label="Undo" shortcut={formatShortcut("Ctrl+Z")} disabled={!editor.canUndo} onSelect={() => editor.undo()} />
      <MenuItem icon={RedoIcon} label="Redo" shortcut={isMac() ? "⇧⌘Z" : "Ctrl+Y"} disabled={!editor.canRedo} onSelect={() => editor.redo()} />
    </Show>
  );
}

export const CanvasMenu = (props: { editor: SchematicEditor; onPaste: () => void }) => (
  <EditMenu editor={props.editor} onPaste={props.onPaste}>
    <CanvasItems editor={props.editor} />
  </EditMenu>
);

function CanvasItems(props: { editor: SchematicEditor }) {
  const editor = untrack(() => props.editor);
  const connections = editor.selectedConnections;
  const { canRaise, canLower } = editor.stacking;
  return (
    <>
      <Show when={connections.some((connection) => connection.waypoints)}>
        <MenuSeparator />
        <MenuItem icon={ResetIcon} label="Reset path" onSelect={() => editor.resetSelectedPaths()} />
      </Show>
      <Show when={canTurn(editor.selectedWidgets)}>
        <MenuSeparator />
        <For each={TURNS}>
          {({ turn, icon, label, shortcut }) => (
            <MenuItem icon={icon} label={label} shortcut={formatShortcut(shortcut)} onSelect={() => editor.turnSelected(turn)} />
          )}
        </For>
      </Show>
      <MenuSeparator />
      <MenuItem
        icon={GridIcon}
        label={editor.getState().selectedIds.size > 0 ? "Align selection to grid" : "Align everything to grid"}
        disabled={editor.getState().document.widgets.length === 0}
        onSelect={() => editor.alignToGrid()}
      />
      <MenuSeparator />
      <For each={STACKING}>
        {({ move, icon, label, shortcut }) => (
          <MenuItem
            icon={icon}
            label={label}
            shortcut={formatShortcut(shortcut)}
            disabled={move === "front" || move === "forward" ? !canRaise : !canLower}
            onSelect={() => editor.reorderSelected(move)}
          />
        )}
      </For>
    </>
  );
}
