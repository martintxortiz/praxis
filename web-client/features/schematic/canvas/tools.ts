import { alignDraft, findTarget, type Draft } from "../editing/connect.ts";
import { planMove, snapPlan, snapRects, type MovePlan } from "../editing/moving.ts";
import { dragSegment } from "../editing/segments.ts";
import { resizeRect } from "../editing/snapping.ts";
import { sameEnd, type ConnectionEnd } from "../model/connection.ts";
import { mapChanged, moveWidgets, type SchematicDocument } from "../model/document.ts";
import { boundsOf, growRect, lineCrossesRect, otherAxis, rectsIntersect, type Axis, type Point, type Rect } from "../model/geometry.ts";
import { endPoint } from "../model/ports.ts";
import { SCREEN } from "../model/style.ts";
import { moveAnchors } from "../routing/junctions.ts";
import { definitionOf, type Widget } from "../widgets/registry.ts";
import { roundTo, toggled } from "../../../lib/values.ts";
import type { CanvasView } from "./canvas-view.ts";
import { screenDistance, type PointerInput } from "./drag.ts";
import { bodyAt, cursorFor, drawingOrder, segmentTargetAt, type Target } from "./pick.ts";

/** What pressing the mouse button does on each kind of target. */

type TargetOf<K extends Target["kind"]> = Extract<Target, { kind: K }>;

/** Measures how far the pointer moved on the canvas, also when the view is zoomed or moved in the meantime. */
function offsetFrom(view: CanvasView, start: PointerInput): (pointer: PointerInput) => Point {
  const from = view.toCanvas(start);
  return (pointer) => {
    const to = view.toCanvas(pointer);
    return { x: to.x - from.x, y: to.y - from.y };
  };
}

/** How close things must be to line up, in canvas units. Give an axis when both are handled on their own. */
function snapReach({ guides, viewport }: CanvasView, axis?: Axis): number {
  const isLinedUp = guides.some((guide) => axis === undefined || guide.axis === axis);
  return (isLinedUp ? SCREEN.alignHold : SCREEN.alignSnap) / viewport.scale;
}

/** Moves the view. Without movement it is a click, which runs `click`. */
function startPan(view: CanvasView, start: PointerInput, click?: () => void) {
  let last = start;
  view.startDrag(start, {
    cursor: click ? "pointer" : "grabbing",
    move(pointer) {
      const { x, y } = view.viewport;
      view.setCursor("grabbing");
      view.setViewport({ ...view.viewport, x: x + pointer.clientX - last.clientX, y: y + pointer.clientY - last.clientY });
      last = pointer;
    },
    drop() {},
    click,
  });
}

/** Handles pressing a mouse button on the canvas. */
export function press(view: CanvasView, start: PointerInput & { readonly button: number }) {
  view.movePointer(start);
  if (start.button === 1) startPan(view, start);
  else if (start.button !== 0) return;
  else if (view.isPanning) startPan(view, start, view.clickActionAt(start) ?? undefined);
  else if (view.hover) pressTarget(view, start, view.hover.target);
}

function pressTarget(view: CanvasView, start: PointerInput, target: Target) {
  const { editor } = view;
  const { selectedIds } = editor.getState();
  const isAdding = start.ctrlKey || start.metaKey;
  switch (target.kind) {
    case "resize":
      return startResize(view, start, target);
    case "segment":
      return startSegmentDrag(view, start, target);
    case "port":
    case "junction":
      return startConnecting(view, start, target.end);
    case "connectionEnd": {
      const { connection, end } = target;
      return startConnecting(view, start, end === "from" ? connection.to : connection.from, { id: connection.id, end });
    }
    case "widget":
      return pressWidget(view, start, target.widget);
    case "connection": {
      const { id } = target.connection;
      return editor.select(isAdding ? toggled(selectedIds, id) : new Set([id]), { openProperties: true });
    }
    case "canvas":
      if (start.shiftKey) return startMarquee(view, start, target);
      if (!isAdding) editor.select(new Set());
      return startPan(view, start);
  }
}

/** Selects the widget and starts moving the selection. With Shift, a click adds or removes it instead. */
function pressWidget(view: CanvasView, start: PointerInput, widget: Widget) {
  const { editor } = view;
  const before = editor.getState().selectedIds;
  const wasSelected = before.has(widget.id);
  const openProperties = { openProperties: true };

  if (start.shiftKey) {
    startMove(view, start, {
      begin: () => editor.select(new Set([...before, widget.id]), openProperties),
      click: () => editor.select(toggled(before, widget.id), openProperties),
      cancel: () => editor.select(before),
    });
  } else if (start.ctrlKey || start.metaKey) {
    editor.select(toggled(before, widget.id), openProperties);
    if (!wasSelected) startMove(view, start);
  } else {
    // Pressing on a selected widget keeps the others selected in case they are dragged along.
    editor.select(wasSelected ? before : new Set([widget.id]), openProperties);
    startMove(view, start, { click: () => editor.select(new Set([widget.id]), openProperties) });
  }
}

function startMove(
  view: CanvasView,
  start: PointerInput,
  { begin, click, cancel }: { begin?: () => void; click?: () => void; cancel?: () => void } = {},
) {
  const { editor } = view;
  const { document } = editor.getState();
  let plan: MovePlan | null = null;
  let anchors = editor.anchorJunctions();
  let by: Point = { x: 0, y: 0 };
  let lockedTo: Axis | null = null;
  const offsetTo = offsetFrom(view, start);

  view.startDrag(start, {
    cursor: "grabbing",
    hidesPorts: true,
    move(pointer) {
      if (!plan) {
        begin?.();
        const { selectedIds } = editor.getState();
        anchors = editor.anchorJunctions(selectedIds);
        plan = planMove(editor.layout, document.connections, selectedIds, view.visible);
        if (!plan) return;
      }
      // Shift keeps the movement on one axis: the main direction, fixed once that is clear.
      const moved = offsetTo(pointer);
      const mainAxis: Axis = Math.abs(moved.x) >= Math.abs(moved.y) ? "x" : "y";
      if (!pointer.shiftKey) lockedTo = null;
      else if (screenDistance(start, pointer) >= 6) lockedTo ??= mainAxis;
      const still = pointer.shiftKey ? otherAxis(lockedTo ?? mainAxis) : undefined;

      // Whole units, except where something else has to be met exactly. What is shown now is what the drop keeps.
      by = { x: Math.round(moved.x), y: Math.round(moved.y) };
      if (still) by = { ...by, [still]: 0 };
      const snapped = pointer.altKey ? null : snapPlan(plan, by, { x: snapReach(view, "x"), y: snapReach(view, "y") }, still);
      if (snapped) by = { x: roundTo(by.x + snapped.offset.x, 2), y: roundTo(by.y + snapped.offset.y, 2) };
      view.guides = snapped?.guides ?? [];
      editor.showPreview(moveWidgets(document, editor.getState().selectedIds, by), moveAnchors(anchors, by));
    },
    drop: () => editor.commit(moveWidgets(document, editor.getState().selectedIds, by), { anchors: moveAnchors(anchors, by) }),
    click,
    cancel,
  });
}

function startResize(view: CanvasView, start: PointerInput, target: TargetOf<"resize">) {
  const { placed, handle } = target;
  const { editor } = view;
  const { widget, rect: origin } = placed;
  const { document } = editor.getState();
  const definition = definitionOf(widget.kind);
  const anchors = editor.anchorJunctions(new Set([widget.id]));
  const others = snapRects(editor.layout, view.visible, new Set([widget.id])).map(({ rect }) => ({ rect, flow: { x: 0.5, y: 0.5 } }));
  let resized: SchematicDocument = document;
  const offsetTo = offsetFrom(view, start);

  view.startDrag(start, {
    cursor: cursorFor(target),
    hidesPorts: true,
    move(pointer) {
      const { rect, guides } = resizeRect(origin, handle, offsetTo(pointer), {
        min: definition.minSize(widget),
        fromCenter: pointer.altKey,
        keepAspect: pointer.shiftKey || definition.locksAspect === true,
        others: pointer.ctrlKey || pointer.metaKey ? [] : others,
        reach: snapReach(view),
      });
      const isUnchanged = rect.x === origin.x && rect.y === origin.y && rect.width === origin.width && rect.height === origin.height;
      resized = isUnchanged ? document : { ...document, widgets: mapChanged(document.widgets, (w) => (w.id === widget.id ? { ...w, ...rect } : w)) };
      view.guides = guides;
      editor.showPreview(resized, anchors);
    },
    drop: () => editor.commit(resized, { anchors }),
  });
}

/** Selects everything the box touches, in addition to what was selected. */
function startMarquee(view: CanvasView, start: PointerInput, { clicked }: TargetOf<"canvas">) {
  const { editor } = view;
  const before = editor.getState().selectedIds;
  const corner = view.toCanvas(start);
  view.startDrag(start, {
    cursor: "crosshair",
    hidesPorts: true,
    move(pointer) {
      const box = boundsOf([corner, view.toCanvas(pointer)])!;
      const { placed, routes } = editor.layout;
      const inBox = [
        ...[...placed].filter(([, { rect }]) => rectsIntersect(box, rect)),
        ...[...routes].filter(([, route]) => touchesRect(route, box)),
      ].map(([id]) => id);
      view.marquee = box;
      editor.select(new Set([...before, ...inBox]));
    },
    drop: () => editor.select(editor.getState().selectedIds, { openProperties: true }),
    click() {
      if (clicked?.kind === "widget") editor.select(toggled(before, clicked.widget.id), { openProperties: true });
      else if (clicked?.kind === "connection") editor.select(toggled(before, clicked.connection.id), { openProperties: true });
    },
    cancel: () => editor.select(before),
  });
}

/** Draws a new connection from `anchor`, or moves one end of an existing connection. */
function startConnecting(view: CanvasView, start: PointerInput, anchor: ConnectionEnd, edited?: Draft["edited"]) {
  const { editor } = view;
  const anchorPoint = endPoint(anchor, editor.layout);
  if (!anchorPoint) return;
  const { connections } = editor.getState().document;
  const otherRoutes = visibleRoutes(view, edited?.id);
  let draft: Draft = { anchor, anchorPoint, edited, pointer: view.toCanvas(start), target: null };

  view.startDrag(start, {
    cursor: "crosshair",
    move(pointer) {
      const { scale } = view.viewport;
      const { layout } = editor;
      const snaps = !pointer.altKey;
      const widgets = drawingOrder(editor).flatMap(({ id }) => layout.placed.get(id) ?? []);
      draft = { ...draft, pointer: view.toCanvas(pointer), target: null };
      const target = findTarget({ draft, widgets, connections, layout, otherRoutes, scale, snaps });
      const aligned = alignDraft({ ...draft, target }, otherRoutes, snaps ? SCREEN.alignSnap / scale : 0);
      draft = { ...draft, target, pointer: aligned.pointer };
      view.draft = draft;
      view.guides = aligned.guides;
    },
    drop() {
      const end = draft.target?.end;
      if (!end) return;
      if (!edited) return editor.connect(anchor, end);
      const current = connections.find((c) => c.id === edited.id);
      if (current && !sameEnd(current[edited.end], end)) editor.reconnect(edited.id, edited.end, end);
    },
  });
  view.draft = draft;
}

function startSegmentDrag(view: CanvasView, start: PointerInput, target: TargetOf<"segment">) {
  const { connection, segment, route } = target;
  const { editor } = view;
  const { document } = editor.getState();
  const anchors = editor.anchorJunctions();
  const widgetRects = [...editor.layout.placed.values()].map(({ rect }) => rect);
  const surroundings = {
    widgetRects,
    visibleRects: widgetRects.filter((rect) => rectsIntersect(rect, view.visible)),
    otherRoutes: visibleRoutes(view, connection.id),
  };
  let reshaped = document;
  const across = otherAxis(segment.axis);
  const offsetTo = offsetFrom(view, start);

  view.startDrag(start, {
    cursor: cursorFor(target),
    move(pointer) {
      const reach = pointer.altKey ? 0 : snapReach(view);
      const position = route[segment.index][across] + offsetTo(pointer)[across];
      const { waypoints, guides } = dragSegment(route, segment.index, position, reach, surroundings);
      const change = { waypoints: waypoints.length > 0 ? waypoints : undefined };
      reshaped = { ...document, connections: mapChanged(document.connections, (c) => (c.id === connection.id ? { ...c, ...change } : c)) };
      view.guides = guides;
      editor.showPreview(reshaped, anchors);
    },
    drop: () => editor.commit(reshaped, { anchors }),
  });
  view.draggedSegment = segment.index;
}

/** Straightens a path that was shaped by hand, or starts editing what is under the pointer. */
export function doubleClick(view: CanvasView, pointer: PointerInput & { readonly button: number }) {
  const { editor } = view;
  const { isEditing } = editor.getState();
  if (pointer.button !== 0 || (isEditing && view.isPanning) || view.clickActionAt(pointer)) return;
  const point = view.toCanvas(pointer);
  const { scale } = view.viewport;
  if (isEditing && segmentTargetAt(editor, point, scale)?.connection.waypoints) return editor.resetSelectedPaths();
  const body = bodyAt(editor, point, scale);
  if (body.kind === "canvas") return;
  editor.setEditing(true);
  editor.select(new Set([body.kind === "widget" ? body.widget.id : body.connection.id]), { openProperties: true });
}

/** Selects what a context menu opened here is about. */
export function selectForMenu(view: CanvasView, point: Point) {
  const { editor } = view;
  const body = bodyAt(editor, point, view.viewport.scale);
  const id = body.kind === "widget" ? body.widget.id : body.kind === "connection" ? body.connection.id : null;
  if (!id) editor.select(new Set());
  else if (!editor.getState().selectedIds.has(id)) editor.select(new Set([id]));
}

/** Also true for a line that only meets the edge, and for a box without any width or height. */
const touchesRect = (route: readonly Point[], rect: Rect) => lineCrossesRect(route, growRect(rect, 1e-6));

const visibleRoutes = (view: CanvasView, exceptId?: string): (readonly Point[])[] =>
  [...view.editor.layout.routes].filter(([id, route]) => id !== exceptId && touchesRect(route, view.visible)).map(([, route]) => route);
