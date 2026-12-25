import type { DragEvent as ReactDragEvent, MouseEvent as ReactMouseEvent, TouchEvent as ReactTouchEvent } from "react";
import { hasDraggedChannels, readDraggedChannels } from "@/lib/channel-dnd";
import {
  SCHEMATIC_STYLE,
  cloneEndpoint,
  createWidgetFromAsset,
  createWidgetsFromChannels,
  fitBoundsInViewport,
  getZOrderAvailability,
  hasDraggedAsset,
  hitTestResizeHandle,
  hitTestSequenceButton,
  hitTestToggleButton,
  hitTestWidget,
  isInteractiveValveWidget,
  isSequenceWidget,
  isToggleWidget,
  nudgeDeltaFromKey,
  readDraggedAsset,
  resetViewportZoom,
  resolveWidgetSymbol,
  zoomViewportAt,
} from "@/lib/schematic";
import type { SchematicMenuState } from "../schematic-context-menu";
import { EMPTY_SELECTION, getSchematicClipboard, toggleInSet, type SchematicController } from "./controller";
import {
  startConnectionDrag,
  startMarqueeDrag,
  startOperateOrPanDrag,
  startPanDrag,
  startResizeDrag,
  startSegmentDrag,
  startWidgetDrag,
} from "./drags";
import {
  getSingleSelectedWidget,
  hitTestCanvasBody,
  hitTestSelectedConnectionSegment,
  pickEditTarget,
  updateHoverAt,
} from "./picking";

const EDIT_BLOCKED = 'input, textarea, select, [contenteditable="true"], [data-tree-row], [role="dialog"], [role="menu"], [role="menuitem"]';
const ESC_BLOCKED = 'input, textarea, select, [contenteditable="true"], [role="dialog"], [role="listbox"], [role="option"], [role="menu"], [role="menuitem"]';
const SPACE_BLOCKED = 'input, textarea, select, button, a, [contenteditable="true"], [role="button"], [role="menu"], [role="menuitem"]';

const isTargetIn = (target: EventTarget | null, selector: string) =>
  target instanceof HTMLElement && Boolean(target.isContentEditable || target.closest(selector));

function blurExternalFocus(container: HTMLElement | null) {
  const active = document.activeElement;
  if (active instanceof HTMLElement && active !== document.body && !container?.contains(active)) active.blur();
}

export function handleCanvasMouseDown(ctrl: SchematicController, e: ReactMouseEvent<HTMLCanvasElement>) {
  blurExternalFocus(ctrl.container);
  const vp = ctrl.viewport;
  if (!ctrl.canvas || !vp) return;
  ctrl.lastPointer = { clientX: e.clientX, clientY: e.clientY };

  if (e.button === 1) { e.preventDefault(); startPanDrag(ctrl, e.clientX, e.clientY); return; }
  if (e.button !== 0) return;
  if (!ctrl.isEditing || ctrl.spacePressed) {
    if (!ctrl.isEditing && !ctrl.spacePressed) {
      const world = ctrl.clientToWorld(e.clientX, e.clientY);
      if (world) {
        const hit = hitTestWidget(ctrl.widgets, world, ctrl.getWidgetRect, SCHEMATIC_STYLE.borderHitTolerance / vp.scale);
        if (isInteractiveValveWidget(hit)) {
          e.preventDefault();
          startOperateOrPanDrag(ctrl, () => ctrl.toggleInteractiveValve(hit.id), e.clientX, e.clientY);
          return;
        }
        if (isToggleWidget(hit)) {
          const side = hitTestToggleButton(ctrl.getWidgetRect(hit), world, { showLabel: hit.showLabel !== false, size: hit.size });
          if (side) {
            e.preventDefault();
            startOperateOrPanDrag(ctrl, () => ctrl.setToggleValue(hit.id, side), e.clientX, e.clientY);
            return;
          }
        }
        if (isSequenceWidget(hit)) {
          const btn = hitTestSequenceButton(ctrl.getWidgetRect(hit), world, hit.size);
          if (btn) {
            e.preventDefault();
            startOperateOrPanDrag(ctrl, () => ctrl.setSequenceState(hit.id, btn), e.clientX, e.clientY);
            return;
          }
        }
      }
    }
    startPanDrag(ctrl, e.clientX, e.clientY);
    return;
  }

  const world = ctrl.clientToWorld(e.clientX, e.clientY);
  if (!world) return;
  const routes = ctrl.getAllConnectionRoutes();

  if (e.shiftKey) {
    e.preventDefault();
    const single = getSingleSelectedWidget(ctrl);
    const handle = single ? hitTestResizeHandle(ctrl.getWidgetRect(single), world, vp.scale) : null;
    if (single && handle) { startResizeDrag(ctrl, single, ctrl.getWidgetRect(single), handle, e.clientX, e.clientY); return; }
    const body = hitTestCanvasBody(ctrl, world, vp.scale, routes);
    if (body.widget && (!body.isHollowInterior || ctrl.selectedIds.has(body.widget.id))) {
      startWidgetDrag(ctrl, body.widget, e.clientX, e.clientY, { additive: true, deferredShiftToggle: true, wasSelected: ctrl.selectedIds.has(body.widget.id) });
      return;
    }
    startMarqueeDrag(ctrl, world, e.clientX, e.clientY, routes, body);
    return;
  }

  const pick = pickEditTarget(ctrl, world, vp.scale, routes, { shiftKey: false, altKey: e.altKey });
  const initialClient = { clientX: e.clientX, clientY: e.clientY };

  if (e.altKey && pick.resize) {
    e.preventDefault();
    startResizeDrag(ctrl, pick.resize.widget, ctrl.getWidgetRect(pick.resize.widget), pick.resize.handle, e.clientX, e.clientY);
    return;
  }
  if (pick.endpoint) {
    e.preventDefault();
    startConnectionDrag(ctrl, {
      mode: pick.endpoint.end === "from" ? "reconnect-from" : "reconnect-to",
      connectionId: pick.endpoint.connection.id,
      anchor: pick.endpoint.end === "from" ? pick.endpoint.connection.to : pick.endpoint.connection.from,
      initialCursor: world,
      initialClient,
    });
    return;
  }
  if (pick.segment) {
    e.preventDefault();
    startSegmentDrag(ctrl, pick.segment.connection, pick.segment.handle, pick.segment.points, initialClient);
    return;
  }
  if (pick.port || pick.tapNode) {
    e.preventDefault();
    startConnectionDrag(ctrl, {
      mode: "create",
      anchor: pick.port ? cloneEndpoint(pick.port) : { kind: "tap", connectionId: pick.tapNode!.connectionId, t: pick.tapNode!.t },
      initialCursor: world,
      initialClient,
    });
    return;
  }
  if (pick.resize) {
    e.preventDefault();
    startResizeDrag(ctrl, pick.resize.widget, ctrl.getWidgetRect(pick.resize.widget), pick.resize.handle, e.clientX, e.clientY);
    return;
  }

  const body = hitTestCanvasBody(ctrl, world, vp.scale, routes);
  const additive = e.ctrlKey || e.metaKey;

  if (body.widget) {
    e.preventDefault();
    if (additive) {
      const next = toggleInSet(ctrl.selectedIds, body.widget.id);
      const removed = !next.has(body.widget.id);
      ctrl.syncSelection(next, { connectionIds: ctrl.selectedConnectionIds, openProperties: !removed });
      if (removed) return;
    } else if (ctrl.selectedIds.has(body.widget.id)) {
      ctrl.syncSelection(ctrl.selectedIds, { connectionIds: ctrl.selectedConnectionIds, openProperties: true });
    } else {
      ctrl.syncSelection(new Set([body.widget.id]), { openProperties: true });
    }
    startWidgetDrag(ctrl, body.widget, e.clientX, e.clientY, { additive, deferredShiftToggle: false, wasSelected: true });
    return;
  }

  if (body.connection) {
    e.preventDefault();
    if (additive) {
      const nextC = toggleInSet(ctrl.selectedConnectionIds, body.connection.id);
      ctrl.syncSelection(ctrl.selectedIds, { connectionIds: nextC, openProperties: ctrl.selectedIds.size > 0 || nextC.size > 0 });
    } else {
      ctrl.syncSelection(EMPTY_SELECTION, { connectionIds: new Set([body.connection.id]), openProperties: true });
    }
    return;
  }

  if (!additive && (ctrl.selectedIds.size > 0 || ctrl.selectedConnectionIds.size > 0)) {
    ctrl.syncSelection(EMPTY_SELECTION);
    ctrl.clearGuides();
  }
  startPanDrag(ctrl, e.clientX, e.clientY);
}

export function handleCanvasDoubleClick(ctrl: SchematicController, e: ReactMouseEvent<HTMLCanvasElement>) {
  if (e.button !== 0 || ctrl.spacePressed || !ctrl.viewport) return;
  blurExternalFocus(ctrl.container);
  const world = ctrl.clientToWorld(e.clientX, e.clientY);
  if (!world) return;
  const routes = ctrl.getAllConnectionRoutes();

  if (ctrl.isEditing && hitTestSelectedConnectionSegment(ctrl, world, ctrl.viewport.scale, routes)?.connection.waypoints?.length) {
    e.preventDefault();
    ctrl.transformSelectedConnections("reset");
    return;
  }

  const body = hitTestCanvasBody(ctrl, world, ctrl.viewport.scale, routes);
  if (!body.widget && !body.connection) return;
  const hitWidget = body.widget;
  if (
    !ctrl.isEditing &&
    (isInteractiveValveWidget(hitWidget) ||
      (isToggleWidget(hitWidget) &&
        hitTestToggleButton(ctrl.getWidgetRect(hitWidget), world, {
          showLabel: hitWidget.showLabel !== false,
          size: hitWidget.size,
        }) !== null) ||
      (isSequenceWidget(hitWidget) &&
        hitTestSequenceButton(ctrl.getWidgetRect(hitWidget), world, hitWidget.size) !== null))
  ) {
    return;
  }
  e.preventDefault();
  ctrl.enterEditModeImmediate();
  ctrl.syncSelection(body.widget ? new Set([body.widget.id]) : EMPTY_SELECTION, {
    connectionIds: body.connection ? new Set([body.connection.id]) : EMPTY_SELECTION,
    openProperties: true,
  });
}

export function handleCanvasTouchStart(ctrl: SchematicController, e: ReactTouchEvent<HTMLCanvasElement>) {
  if (ctrl.spacePressed || e.touches.length !== 1) return;
  const world = ctrl.clientToWorld(e.touches[0].clientX, e.touches[0].clientY);
  if (!world) return;
  const hit = hitTestWidget(ctrl.hitWidgets(), world, ctrl.getWidgetRect, SCHEMATIC_STYLE.borderHitTolerance / (ctrl.viewport?.scale ?? 1));
  if (!ctrl.isEditing) {
    if (isInteractiveValveWidget(hit)) ctrl.toggleInteractiveValve(hit.id);
    else if (isToggleWidget(hit)) {
      const side = hitTestToggleButton(ctrl.getWidgetRect(hit), world, { showLabel: hit.showLabel !== false, size: hit.size });
      if (side) ctrl.setToggleValue(hit.id, side);
    } else if (isSequenceWidget(hit)) {
      const btn = hitTestSequenceButton(ctrl.getWidgetRect(hit), world, hit.size);
      if (btn) ctrl.setSequenceState(hit.id, btn);
    }
    return;
  }
  if (hit) ctrl.syncSelection(new Set([hit.id]), { openProperties: true });
}

export function handleCanvasDrop(ctrl: SchematicController, e: ReactDragEvent<HTMLDivElement>) {
  const world = ctrl.clientToWorld(e.clientX, e.clientY);
  if (!world) return;

  if (hasDraggedAsset(e.dataTransfer)) {
    const asset = readDraggedAsset(e.dataTransfer);
    if (!asset) return;
    e.preventDefault();
    blurExternalFocus(ctrl.container);
    const created = createWidgetFromAsset(asset, world);
    ctrl.enterEditModeImmediate();
    ctrl.commitWidgets([...ctrl.widgets, created]);
    ctrl.syncSelection(new Set([created.id]), { openProperties: true });
    ctrl.syncTelemetry();
    return;
  }

  if (!ctrl.isEditing || !hasDraggedChannels(e.dataTransfer)) return;
  const channels = readDraggedChannels(e.dataTransfer);
  if (channels.length === 0) return;
  e.preventDefault();
  blurExternalFocus(ctrl.container);
  const created = createWidgetsFromChannels(channels, world);
  ctrl.commitWidgets([...ctrl.widgets, ...created]);
  ctrl.syncSelection(new Set(created.map((w) => w.id)), { openProperties: true });
  ctrl.syncTelemetry();
}

export function buildContextMenuState(ctrl: SchematicController, clientX: number, clientY: number): SchematicMenuState | null {
  if (ctrl.spacePressed || ctrl.isDragging() || !ctrl.viewport) return null;
  if (!ctrl.isEditing) return { kind: "view" };
  const world = ctrl.clientToWorld(clientX, clientY);
  if (!world) return null;
  const body = hitTestCanvasBody(ctrl, world, ctrl.viewport.scale, ctrl.getAllConnectionRoutes());

  let nextW = ctrl.selectedIds, nextC = ctrl.selectedConnectionIds;
  if (body.widget) {
    if (!ctrl.selectedIds.has(body.widget.id)) { nextW = new Set([body.widget.id]); nextC = EMPTY_SELECTION; }
  } else if (body.connection) {
    if (!ctrl.selectedConnectionIds.has(body.connection.id)) { nextW = EMPTY_SELECTION; nextC = new Set([body.connection.id]); }
  } else {
    nextW = nextC = EMPTY_SELECTION;
  }
  if (nextW !== ctrl.selectedIds || nextC !== ctrl.selectedConnectionIds) {
    ctrl.syncSelection(nextW, { connectionIds: nextC });
    ctrl.clearGuides();
  }

  const hasW = nextW.size > 0, hasC = nextC.size > 0;
  const z = getZOrderAvailability(ctrl.widgets, nextW);
  return {
    kind: "edit",
    world,
    canCopy: hasW,
    canCut: hasW,
    canPaste: Boolean(getSchematicClipboard()?.widgets.length),
    canDelete: hasW || hasC,
    canReverseConnections: hasC,
    canResetConnections: hasC && ctrl.connections.some((c) => nextC.has(c.id) && Boolean(c.waypoints?.length)),
    canBringForward: hasW && z.canBringForward,
    canSendBackward: hasW && z.canSendBackward,
    canUndo: ctrl.history.past.length > 0,
    canRedo: ctrl.history.future.length > 0,
  };
}

export function handleKeyDown(ctrl: SchematicController, e: KeyboardEvent) {
  if (e.code === "Escape") {
    if (!e.defaultPrevented && !isTargetIn(e.target, ESC_BLOCKED)) { ctrl.syncSelection(EMPTY_SELECTION); ctrl.clearGuides(); }
    return;
  }

  const blocked = isTargetIn(e.target, EDIT_BLOCKED);
  const mod = (e.ctrlKey || e.metaKey) && !e.altKey;
  const key = e.key.toLowerCase();

  if (!blocked && !ctrl.isDragging() && ctrl.viewport) {
    const center = { x: ctrl.size.width / 2, y: ctrl.size.height / 2 };
    if (mod && (e.key === "+" || e.key === "=" || e.code === "Equal" || e.code === "NumpadAdd")) {
      e.preventDefault(); ctrl.applyViewportZoom(zoomViewportAt(ctrl.viewport, 1.25, center)); return;
    }
    if (mod && (e.key === "-" || e.key === "_" || e.code === "Minus" || e.code === "NumpadSubtract")) {
      e.preventDefault(); ctrl.applyViewportZoom(zoomViewportAt(ctrl.viewport, 1 / 1.25, center)); return;
    }
    if (mod && !e.shiftKey && (e.key === "0" || e.code === "Digit0" || e.code === "Numpad0")) {
      e.preventDefault(); ctrl.applyViewportZoom(resetViewportZoom(ctrl.viewport, ctrl.size)); return;
    }
    if (!mod && !e.altKey && e.shiftKey && (e.code === "Digit1" || e.code === "Digit2")) {
      const onlySel = e.code === "Digit2";
      const bounds = ctrl.collectDocumentBounds(onlySel);
      if (!onlySel || bounds) {
        e.preventDefault();
        ctrl.applyViewportZoom(fitBoundsInViewport(bounds, ctrl.size, onlySel ? { padding: 64, maxScale: 2 } : { padding: 48, maxScale: 1.5 }));
      }
      return;
    }
  }

  if (ctrl.isEditing && !blocked && !ctrl.isDragging()) {
    if (mod) {
      if (key === "a") {
        e.preventDefault();
        ctrl.syncSelection(new Set(ctrl.widgets.map((w) => w.id)), {
          connectionIds: new Set(ctrl.connections.map((c) => c.id)),
          openProperties: ctrl.widgets.length > 0 || ctrl.connections.length > 0,
        });
        return;
      }
      if (key === "d" && ctrl.selectedIds.size > 0) { e.preventDefault(); ctrl.duplicateSelected(); return; }
      if ((key === "x" || key === "c") && ctrl.selectedIds.size > 0 && !window.getSelection()?.toString()) {
        if (key === "x" ? ctrl.cutSelected() : ctrl.copySelected()) e.preventDefault();
        return;
      }
      if (key === "v" && getSchematicClipboard()?.widgets.length) { e.preventDefault(); ctrl.pasteClipboard(); return; }
      if (key === "z" || (key === "y" && !e.shiftKey)) { e.preventDefault(); ctrl.applyHistoryStep(key === "y" || e.shiftKey ? "redo" : "undo"); return; }
      if (ctrl.selectedIds.size > 0 && (e.code === "BracketRight" || e.key === "]" || e.key === "}")) { e.preventDefault(); ctrl.reorderSelected(e.shiftKey ? "front" : "forward"); return; }
      if (ctrl.selectedIds.size > 0 && (e.code === "BracketLeft" || e.key === "[" || e.key === "{")) { e.preventDefault(); ctrl.reorderSelected(e.shiftKey ? "back" : "backward"); return; }
    }
    if (!mod && !e.altKey && key === "r" && ctrl.selectedIds.size > 0) {
      const hasSymbol = ctrl.widgets.some((w) => ctrl.selectedIds.has(w.id) && Boolean(resolveWidgetSymbol(w)));
      if (hasSymbol) {
        e.preventDefault();
        ctrl.applyPatch({ widgetPatch: { rotationDelta: e.shiftKey ? -90 : 90 } });
        return;
      }
    }
    if ((e.key === "Delete" || e.key === "Backspace") && (ctrl.selectedIds.size > 0 || ctrl.selectedConnectionIds.size > 0)) {
      e.preventDefault(); ctrl.deleteSelected(); return;
    }
    const delta = nudgeDeltaFromKey(e.key, e.shiftKey);
    if (delta && ctrl.selectedIds.size > 0) { e.preventDefault(); ctrl.nudgeSelected(delta); return; }
  }

  if ((e.key === "Shift" || e.key === "Alt") && !e.repeat && ctrl.isEditing && !ctrl.spacePressed && !ctrl.isDragging()) {
    if (ctrl.lastPointer) updateHoverAt(ctrl, ctrl.lastPointer.clientX, ctrl.lastPointer.clientY, e.shiftKey || e.key === "Shift", e.altKey || e.key === "Alt");
    else if (e.key === "Shift" && ctrl.canvas) ctrl.canvas.style.cursor = "crosshair";
    return;
  }
  if (e.code === "Space" && !e.repeat && !isTargetIn(e.target, SPACE_BLOCKED)) {
    e.preventDefault();
    ctrl.spacePressed = true;
    ctrl.clearHover();
    if (ctrl.canvas && !ctrl.isDragging()) ctrl.canvas.style.cursor = "grab";
    ctrl.scheduleDraw();
  }
}

export function handleKeyUp(ctrl: SchematicController, e: KeyboardEvent) {
  if (e.code === "Space" && ctrl.spacePressed) {
    ctrl.spacePressed = false;
    if (ctrl.canvas && !ctrl.isDragging() && ctrl.canvas.style.cursor === "grab") ctrl.canvas.style.cursor = "";
    if (ctrl.lastPointer && !ctrl.isDragging()) updateHoverAt(ctrl, ctrl.lastPointer.clientX, ctrl.lastPointer.clientY, e.shiftKey, e.altKey);
    ctrl.scheduleDraw();
  } else if ((e.key === "Shift" || e.key === "Alt") && !ctrl.isDragging()) {
    if (ctrl.lastPointer && ctrl.isEditing && !ctrl.spacePressed) updateHoverAt(ctrl, ctrl.lastPointer.clientX, ctrl.lastPointer.clientY, e.shiftKey, e.altKey);
    else if (e.key === "Shift" && ctrl.canvas?.style.cursor === "crosshair") ctrl.canvas.style.cursor = "";
  }
}
