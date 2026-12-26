"use client";

import {
  ArrowsHorizontal,
  BringForward,
  BringToFront,
  Copy,
  Cut,
  Edit,
  Paste,
  Redo,
  Reset,
  SendBackward,
  SendToBack,
  TrashCan,
  Undo,
} from "@carbon/icons-react";
import { MenuItem, MenuPopup, MenuSeparator, isMac } from "@/components/ui/menu";
import type { Point } from "../model/geometry";
import { useEditorState } from "../use-editor-state";
import type { CanvasView } from "./canvas-view";

const STACKING = [
  { move: "front", icon: BringToFront, label: "Bring to Front", windows: "Ctrl+Shift+]", mac: "⇧⌘]" },
  { move: "forward", icon: BringForward, label: "Bring Forward", windows: "Ctrl+]", mac: "⌘]" },
  { move: "backward", icon: SendBackward, label: "Send Backward", windows: "Ctrl+[", mac: "⌘[" },
  { move: "back", icon: SendToBack, label: "Send to Back", windows: "Ctrl+Shift+[", mac: "⇧⌘[" },
] as const;

/** Context menu of the canvas. The shortcuts themselves are in `shortcuts.ts`. */
export function CanvasMenu({ view, point }: { view: CanvasView; point: Point }) {
  const { editor } = view;
  const { isEditing, selectedIds } = useEditorState(editor, (state) => state);
  if (!isEditing) {
    return (
      <MenuPopup className="min-w-50">
        <MenuItem icon={Edit} label="Edit" onClick={() => editor.setEditing(true)} />
      </MenuPopup>
    );
  }

  const keys = (windows: string, mac: string) => (isMac() ? mac : windows);
  const hasWidgets = editor.selectedWidgets.length > 0;
  const connections = editor.selectedConnections;
  const { canRaise, canLower } = editor.stacking;
  return (
    <MenuPopup className="min-w-50">
      <MenuItem icon={Cut} label="Cut" shortcut={keys("Ctrl+X", "⌘X")} disabled={!hasWidgets} onClick={() => editor.cutSelected()} />
      <MenuItem icon={Copy} label="Copy" shortcut={keys("Ctrl+C", "⌘C")} disabled={!hasWidgets} onClick={() => editor.copySelected()} />
      <MenuItem icon={Paste} label="Paste" shortcut={keys("Ctrl+V", "⌘V")} onClick={() => void view.pasteAt(point)} />
      <MenuItem icon={Copy} label="Duplicate" shortcut={keys("Ctrl+D", "⌘D")} disabled={!hasWidgets} onClick={() => editor.duplicateSelected()} />
      <MenuItem
        icon={TrashCan}
        label="Delete"
        shortcut={keys("Del", "⌫")}
        disabled={selectedIds.size === 0}
        onClick={() => editor.deleteSelected()}
      />
      {connections.length > 0 && (
        <>
          <MenuSeparator />
          <MenuItem icon={ArrowsHorizontal} label="Reverse Direction" onClick={() => editor.reverseSelected()} />
          {connections.some((connection) => connection.waypoints) && (
            <MenuItem icon={Reset} label="Reset Path" onClick={() => editor.resetSelectedPaths()} />
          )}
        </>
      )}
      <MenuSeparator />
      {STACKING.map(({ move, icon, label, windows, mac }) => (
        <MenuItem
          key={move}
          icon={icon}
          label={label}
          shortcut={keys(windows, mac)}
          disabled={move === "front" || move === "forward" ? !canRaise : !canLower}
          onClick={() => editor.reorderSelected(move)}
        />
      ))}
      <MenuSeparator />
      <MenuItem icon={Undo} label="Undo" shortcut={keys("Ctrl+Z", "⌘Z")} disabled={!editor.canUndo} onClick={() => editor.undo()} />
      <MenuItem icon={Redo} label="Redo" shortcut={keys("Ctrl+Y", "⇧⌘Z")} disabled={!editor.canRedo} onClick={() => editor.redo()} />
    </MenuPopup>
  );
}
