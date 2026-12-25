"use client";

import { ContextMenu } from "@base-ui/react/context-menu";
import { ErrorFilled } from "@carbon/icons-react";
import { useEffect, useEffectEvent, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { useDashboard } from "@/components/dashboard/dashboard-provider";
import { hasDraggedChannels } from "@/lib/channel-dnd";
import type { WorkspaceLeafNode } from "@/lib/nodes";
import {
  SCHEMATIC_STYLE,
  hasDraggedAsset,
  invalidateTextMetricsCache,
  subscribeSymbols,
  wheelToViewport,
  type SchematicConnection,
  type SchematicWidget,
} from "@/lib/schematic";
import { SchematicContextMenuPopup, type SchematicMenuState } from "./schematic-context-menu";
import { SchematicController } from "./schematic/controller";
import {
  buildContextMenuState,
  handleCanvasDoubleClick,
  handleCanvasDrop,
  handleCanvasMouseDown,
  handleCanvasTouchStart,
  handleKeyDown,
  handleKeyUp,
} from "./schematic/events";
import { updateHoverAt } from "./schematic/picking";

export function SchematicCanvas({
  workspace,
  initialWidgets,
  initialConnections = [],
}: {
  workspace: WorkspaceLeafNode;
  initialWidgets: SchematicWidget[];
  initialConnections?: SchematicConnection[];
}) {
  const { editingWorkspaceId, toggleWorkspaceEdit, setSchematicInspector, clearSchematicInspector } =
    useDashboard();
  const isEditing = editingWorkspaceId === workspace.id;

  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const menuActionsRef = useRef<ContextMenu.Root.Actions | null>(null);
  const ctrlRef = useRef<SchematicController | null>(null);

  const [saveError, setSaveError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [menuState, setMenuState] = useState<SchematicMenuState | null>(null);

  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(id);
  }, [notice]);

  const initController = useEffectEvent(() => {
    const ctrl = new SchematicController(initialWidgets, initialConnections, isEditing, {
      workspaceId: workspace.id,
      onEnterEditMode: () => toggleWorkspaceEdit(workspace.id),
      onSetInspector: setSchematicInspector,
      onSaveError: setSaveError,
      onNotice: setNotice,
    });
    ctrl.container = containerRef.current;
    ctrl.canvas = canvasRef.current;
    return ctrl;
  });

  // Keep host callbacks fresh without tearing down controller state.
  useEffect(() => {
    if (!ctrlRef.current) return;
    ctrlRef.current.host = {
      workspaceId: workspace.id,
      onEnterEditMode: () => toggleWorkspaceEdit(workspace.id),
      onSetInspector: setSchematicInspector,
      onSaveError: setSaveError,
      onNotice: setNotice,
    };
  }, [setSchematicInspector, toggleWorkspaceEdit, workspace.id]);

  // Single lifecycle effect: controller, ResizeObserver, wheel zoom, font metrics, keyboard, telemetry.
  useEffect(() => {
    const el = containerRef.current;
    const canvas = canvasRef.current;
    if (!el || !canvas) return;

    const ctrl = initController();
    ctrlRef.current = ctrl;
    ctrl.syncTelemetry();

    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      if (width <= 0 || height <= 0) return;

      const rect = el.getBoundingClientRect();
      const prevOrigin = ctrl.origin;
      ctrl.origin = { left: rect.left, top: rect.top };

      if (!ctrl.viewport) {
        ctrl.viewport = { x: Math.round(width / 2), y: Math.round(height / 2), scale: 1 };
      } else if (prevOrigin && (rect.left !== prevOrigin.left || rect.top !== prevOrigin.top)) {
        ctrl.viewport = {
          x: ctrl.viewport.x - (rect.left - prevOrigin.left),
          y: ctrl.viewport.y - (rect.top - prevOrigin.top),
          scale: ctrl.viewport.scale,
        };
      }
      ctrl.size = { width, height };
      ctrl.drawNow();
    });
    observer.observe(el);

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (!ctrl.viewport) return;
      const rect = el.getBoundingClientRect();
      const next = wheelToViewport(ctrl.viewport, e, { x: e.clientX - rect.left, y: e.clientY - rect.top });
      if (next) ctrl.applyViewportZoom(next);
    };
    const onKeyDown = (e: KeyboardEvent) => handleKeyDown(ctrl, e);
    const onKeyUp = (e: KeyboardEvent) => handleKeyUp(ctrl, e);
    const onBlur = () => {
      if (!ctrl.isDragging() && (canvas.style.cursor === "crosshair" || canvas.style.cursor === "grab")) {
        canvas.style.cursor = "";
      }
      if (ctrl.spacePressed) {
        ctrl.spacePressed = false;
        ctrl.scheduleDraw();
      }
    };

    canvas.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    const unsubSymbols = subscribeSymbols(() => {
      ctrl.invalidateRoutes();
      ctrl.scheduleDraw();
    });

    let cancelled = false;
    document.fonts
      ?.load(`400 ${SCHEMATIC_STYLE.textFontSize}px "IBM Plex Mono"`)
      .then(() => document.fonts.ready)
      .then(() => {
        if (cancelled) return;
        invalidateTextMetricsCache();
        ctrl.invalidateRoutes();
        ctrl.scheduleDraw();
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      unsubSymbols();
      observer.disconnect();
      canvas.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      ctrl.dispose();
      ctrlRef.current = null;
      clearSchematicInspector(workspace.id);
    };
  }, [clearSchematicInspector, workspace.id]);

  // Sync edit mode into controller and close context menu on toggle.
  useEffect(() => {
    menuActionsRef.current?.close();
    ctrlRef.current?.syncEditMode(isEditing);
  }, [isEditing]);

  const openMenuAt = (clientX: number, clientY: number) => {
    const next = ctrlRef.current ? buildContextMenuState(ctrlRef.current, clientX, clientY) : null;
    if (!next) return false;
    setMenuState(next);
    return true;
  };

  const handleContextMenu = (e: ReactMouseEvent<HTMLDivElement> & { preventBaseUIHandler?: () => void }) => {
    if (ctrlRef.current?.isDragging()) {
      e.preventDefault();
      e.preventBaseUIHandler?.();
      return;
    }
    if (e.target !== canvasRef.current || !openMenuAt(e.clientX, e.clientY)) {
      e.preventBaseUIHandler?.();
    }
  };

  return (
    <ContextMenu.Root
      actionsRef={menuActionsRef}
      onOpenChange={(open, details) => {
        if (open && typeof TouchEvent !== "undefined" && details.event instanceof TouchEvent) {
          const touch = details.event.touches[0] ?? details.event.changedTouches[0];
          if (!touch || details.event.target !== canvasRef.current || !openMenuAt(touch.clientX, touch.clientY)) {
            details.cancel();
          }
        }
      }}
    >
      <ContextMenu.Trigger
        ref={containerRef}
        data-workspace-id={workspace.id}
        data-editing={isEditing || undefined}
        onContextMenu={handleContextMenu}
        onDragOver={(e) => {
          if (hasDraggedAsset(e.dataTransfer) || (isEditing && hasDraggedChannels(e.dataTransfer))) {
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
          }
        }}
        onDrop={(e) => ctrlRef.current && handleCanvasDrop(ctrlRef.current, e)}
        className="relative flex min-h-0 flex-1 cursor-default overflow-hidden bg-surface select-none"
      >
        <canvas
          ref={canvasRef}
          onMouseDown={(e) => ctrlRef.current && handleCanvasMouseDown(ctrlRef.current, e)}
          onMouseMove={(e) => {
            const ctrl = ctrlRef.current;
            if (!ctrl) return;
            ctrl.lastPointer = { clientX: e.clientX, clientY: e.clientY };
            updateHoverAt(ctrl, e.clientX, e.clientY, e.shiftKey, e.altKey);
          }}
          onMouseLeave={() => {
            const ctrl = ctrlRef.current;
            if (!ctrl) return;
            ctrl.lastPointer = null;
            if (!ctrl.isDragging() && ctrl.clearHover()) ctrl.scheduleDraw();
          }}
          onDoubleClick={(e) => ctrlRef.current && handleCanvasDoubleClick(ctrlRef.current, e)}
          onTouchStart={(e) => ctrlRef.current && handleCanvasTouchStart(ctrlRef.current, e)}
          className="block h-full w-full"
        />

        {(saveError || notice) && (
          <div
            role="alert"
            className={`absolute right-3 bottom-3 z-20 flex items-center gap-2 rounded-[2px] border bg-surface-dialog px-2.5 py-1.5 text-xs text-neutral-100 ${saveError ? "border-danger/50" : "border-line"}`}
          >
            {saveError ? (
              <>
                <ErrorFilled size={14} aria-hidden="true" className="shrink-0 text-danger" />
                <span>{saveError}</span>
                <button
                  type="button"
                  onClick={() => ctrlRef.current?.retrySave()}
                  className="cursor-pointer text-neutral-300 underline hover:text-white"
                >
                  Retry
                </button>
              </>
            ) : (
              <>
                <span>{notice}</span>
                <button
                  type="button"
                  onClick={() => setNotice(null)}
                  className="cursor-pointer text-neutral-400 underline hover:text-white"
                >
                  Dismiss
                </button>
              </>
            )}
          </div>
        )}
      </ContextMenu.Trigger>

      <SchematicContextMenuPopup
        state={menuState}
        actions={{
          onEnterEditMode: () => ctrlRef.current?.enterEditModeImmediate(),
          onCut: () => ctrlRef.current?.cutSelected(),
          onCopy: () => ctrlRef.current?.copySelected(),
          onPaste: () => menuState?.kind === "edit" && ctrlRef.current?.pasteClipboard(menuState.world),
          onDuplicate: () => ctrlRef.current?.duplicateSelected(),
          onDelete: () => ctrlRef.current?.deleteSelected(),
          onReverseConnections: () => ctrlRef.current?.transformSelectedConnections("reverse"),
          onResetConnections: () => ctrlRef.current?.transformSelectedConnections("reset"),
          onBringToFront: () => ctrlRef.current?.reorderSelected("front"),
          onBringForward: () => ctrlRef.current?.reorderSelected("forward"),
          onSendBackward: () => ctrlRef.current?.reorderSelected("backward"),
          onSendToBack: () => ctrlRef.current?.reorderSelected("back"),
          onUndo: () => ctrlRef.current?.applyHistoryStep("undo"),
          onRedo: () => ctrlRef.current?.applyHistoryStep("redo"),
        }}
      />
    </ContextMenu.Root>
  );
}
