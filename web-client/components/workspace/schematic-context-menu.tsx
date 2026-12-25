"use client";

import { ContextMenu } from "@base-ui/react/context-menu";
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
import {
  ContextMenuItem,
  ContextMenuSeparator,
  isMacPlatform,
} from "@/components/ui/context-menu-item";
import { cn } from "@/lib/cn";
import type { Point } from "@/lib/schematic";
import { POPUP_CLASS, POPUP_MOTION } from "@/lib/ui";

export type SchematicMenuState =
  | { kind: "view" }
  | {
      kind: "edit";
      world: Point;
      canCopy: boolean;
      canCut: boolean;
      canPaste: boolean;
      canDelete: boolean;
      canReverseConnections: boolean;
      canResetConnections: boolean;
      canBringForward: boolean;
      canSendBackward: boolean;
      canUndo: boolean;
      canRedo: boolean;
    };

export type SchematicMenuActions = {
  onEnterEditMode: () => void;
  onCut: () => void;
  onCopy: () => void;
  onPaste: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onReverseConnections: () => void;
  onResetConnections: () => void;
  onBringToFront: () => void;
  onBringForward: () => void;
  onSendBackward: () => void;
  onSendToBack: () => void;
  onUndo: () => void;
  onRedo: () => void;
};

export function SchematicContextMenuPopup({
  state,
  actions,
}: {
  state: SchematicMenuState | null;
  actions: SchematicMenuActions;
}) {
  if (!state) return null;

  const isMac = isMacPlatform();
  const mod = isMac ? "⌘" : "Ctrl+";

  return (
    <ContextMenu.Portal>
      <ContextMenu.Positioner className="z-50 outline-none">
        <ContextMenu.Popup className={cn(POPUP_CLASS, POPUP_MOTION, "w-max min-w-50")}>
          {state.kind === "view" ? (
            <ContextMenuItem icon={Edit} label="Edit" onClick={actions.onEnterEditMode} />
          ) : (
            <>
              <ContextMenuItem
                icon={Cut}
                label="Cut"
                shortcut={`${mod}X`}
                disabled={!state.canCut}
                onClick={actions.onCut}
              />
              <ContextMenuItem
                icon={Copy}
                label="Copy"
                shortcut={`${mod}C`}
                disabled={!state.canCopy}
                onClick={actions.onCopy}
              />
              <ContextMenuItem
                icon={Paste}
                label="Paste"
                shortcut={`${mod}V`}
                disabled={!state.canPaste}
                onClick={actions.onPaste}
              />
              <ContextMenuItem
                icon={Copy}
                label="Duplicate"
                shortcut={`${mod}D`}
                disabled={!state.canCopy}
                onClick={actions.onDuplicate}
              />
              <ContextMenuItem
                icon={TrashCan}
                label="Delete"
                shortcut={isMac ? "⌫" : "Del"}
                disabled={!state.canDelete}
                onClick={actions.onDelete}
              />
              {state.canReverseConnections && (
                <>
                  <ContextMenuSeparator />
                  <ContextMenuItem
                    icon={ArrowsHorizontal}
                    label="Reverse Direction"
                    onClick={actions.onReverseConnections}
                  />
                  {state.canResetConnections && (
                    <ContextMenuItem
                      icon={Reset}
                      label="Reset Path"
                      onClick={actions.onResetConnections}
                    />
                  )}
                </>
              )}
              <ContextMenuSeparator />
              <ContextMenuItem
                icon={BringToFront}
                label="Bring to Front"
                shortcut={isMac ? "⇧⌘]" : "Ctrl+Shift+]"}
                disabled={!state.canBringForward}
                onClick={actions.onBringToFront}
              />
              <ContextMenuItem
                icon={BringForward}
                label="Bring Forward"
                shortcut={`${mod}]`}
                disabled={!state.canBringForward}
                onClick={actions.onBringForward}
              />
              <ContextMenuItem
                icon={SendBackward}
                label="Send Backward"
                shortcut={`${mod}[`}
                disabled={!state.canSendBackward}
                onClick={actions.onSendBackward}
              />
              <ContextMenuItem
                icon={SendToBack}
                label="Send to Back"
                shortcut={isMac ? "⇧⌘[" : "Ctrl+Shift+["}
                disabled={!state.canSendBackward}
                onClick={actions.onSendToBack}
              />
              <ContextMenuSeparator />
              <ContextMenuItem
                icon={Undo}
                label="Undo"
                shortcut={`${mod}Z`}
                disabled={!state.canUndo}
                onClick={actions.onUndo}
              />
              <ContextMenuItem
                icon={Redo}
                label="Redo"
                shortcut={isMac ? "⇧⌘Z" : "Ctrl+Y"}
                disabled={!state.canRedo}
                onClick={actions.onRedo}
              />
            </>
          )}
        </ContextMenu.Popup>
      </ContextMenu.Positioner>
    </ContextMenu.Portal>
  );
}
