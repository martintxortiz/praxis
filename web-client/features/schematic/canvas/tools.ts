import { keepEnds } from "../editing/attach.ts";
import { alignDraft, findTarget, type Draft } from "../editing/connect.ts";
import { planMove, snapPlan, snapRects, type MovePlan } from "../editing/moving.ts";
import { dragSegment } from "../editing/segments.ts";
import { fitToSteps, resizeRect } from "../editing/snapping.ts";
import { sameEnd, type ConnectionEnd } from "../model/connection.ts";
import { mapChanged, moveWidgets, type SchematicDocument } from "../model/document.ts";
import {
  boundsOf,
  equalRect,
  growRect,
  lineCrossesRect,
  otherAxis,
  pointInRect,
  rectsIntersect,
  translate,
  type Axis,
  type Point,
  type Rect,
  type Size,
} from "../model/geometry.ts";
import { anchorOf, endPoint, placeWidgets, type PlacedWidget } from "../model/ports.ts";
import { SCREEN } from "../model/style.ts";
import { moveAnchors, type JunctionAnchors } from "../routing/junctions.ts";
import { definitionOf, type Widget } from "../widgets/registry.ts";
import { roundTo, toggled } from "../../../lib/values.ts";
import type { CanvasView } from "./canvas-view.ts";
import { screenDistance, type PointerInput } from "./drag.ts";
import { bodyAt, cursorFor, drawingOrder, segmentTargetAt, type Target } from "./pick.ts";

type TargetOf<K extends Target["kind"]> = Extract<Target, { kind: K }>;

function offsetFrom(view: CanvasView, start: PointerInput): (pointer: PointerInput) => Point {
  const from = view.toCanvas(start);
  return (pointer) => {
    const to = view.toCanvas(pointer);
    return { x: to.x - from.x, y: to.y - from.y };
  };
}

function snapReach({ guides, viewport }: CanvasView, axis?: Axis): number {
  const isLinedUp = guides.some((guide) => axis === undefined || guide.axis === axis);
  return (isLinedUp ? SCREEN.alignHold : SCREEN.alignSnap) / viewport.scale;
}

function startPan(view: CanvasView, start: PointerInput, click?: () => void, cursor = click ? "pointer" : "grabbing") {
  let last = start;
  view.startDrag(start, {
    cursor,
    keepsView: true,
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

function startMeasuring(view: CanvasView, start: PointerInput): boolean {
  if (!start.shiftKey || !view.readingPoint) return false;
  const pointed = view.widgetUnder(view.toCanvas(start));
  const measure = pointed && view.chartTime.measure(pointed.id, pointed.point);
  if (!measure) return false;
  view.startDrag(start, {
    cursor: "crosshair",
    keepsView: true,
    move: (pointer) => measure(view.toCanvas(pointer).x),
    drop() {},
    cancel: () => view.chartTime.stopMeasuring(),
  });
  return true;
}

export function press(view: CanvasView, start: PointerInput & { readonly button: number }) {
  view.movePointer(start);
  if (start.button === 0) view.chartTime.stopMeasuring();
  if (start.button === 1) startPan(view, start);
  else if (start.button !== 0 || startMeasuring(view, start)) return;
  else if (view.isPanning) {
    const control = view.clickActionAt(start);
    if (control) startPan(view, start, control);
    else startPan(view, start, view.seekActionAt(start) ?? undefined, "grabbing");
  }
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
    // Without a drag, a press at the side of a widget is a click on the widget or next to it.
    case "port": {
      const { widgetId } = target.end;
      const rect = editor.layout.placed.get(widgetId)?.rect;
      const isOnWidget = rect !== undefined && pointInRect(view.toCanvas(start), rect);
      return startConnecting(view, start, target.end, {
        click() {
          if (isOnWidget) editor.select(isAdding ? toggled(selectedIds, widgetId) : new Set([widgetId]), { openProperties: true });
          else if (!isAdding) editor.select(new Set());
        },
      });
    }
    case "junction":
      return startConnecting(view, start, target.end);
    case "branch":
      return startConnecting(view, start, target.end, { click: () => editor.select(new Set([target.connection.id]), { openProperties: true }) });
    case "connectionEnd": {
      const { connection, end } = target;
      return startConnecting(view, start, end === "from" ? connection.to : connection.from, { edited: { id: connection.id, end } });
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

function pressWidget(view: CanvasView, start: PointerInput, widget: Widget) {
  const { editor } = view;
  const before = editor.getState().selectedIds;
  const wasSelected = before.has(widget.id);
  const openProperties = { openProperties: true };

  if (start.shiftKey) {
    startMove(view, start, widget.id, {
      begin: () => editor.select(new Set([...before, widget.id]), openProperties),
      click: () => editor.select(toggled(before, widget.id), openProperties),
      cancel: () => editor.select(before),
    });
  } else if (start.ctrlKey || start.metaKey) {
    editor.select(toggled(before, widget.id), openProperties);
    if (!wasSelected) startMove(view, start, widget.id);
  } else {
    editor.select(wasSelected ? before : new Set([widget.id]), openProperties);
    startMove(view, start, widget.id, { click: () => editor.select(new Set([widget.id]), openProperties) });
  }
}

function startMove(
  view: CanvasView,
  start: PointerInput,
  heldId: string,
  { begin, click, cancel }: { begin?: () => void; click?: () => void; cancel?: () => void } = {},
) {
  const { editor } = view;
  const { document } = editor.getState();
  let plan: MovePlan | null = null;
  let anchors: JunctionAnchors | undefined;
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
        plan = planMove(editor.layout, document.connections, selectedIds, view.visible, heldId);
        if (!plan) return;
      }
      const moved = offsetTo(pointer);
      const mainAxis: Axis = Math.abs(moved.x) >= Math.abs(moved.y) ? "x" : "y";
      if (!pointer.shiftKey) lockedTo = null;
      else if (screenDistance(start, pointer) >= 6) lockedTo ??= mainAxis;
      const still = pointer.shiftKey ? otherAxis(lockedTo ?? mainAxis) : undefined;

      by = { x: Math.round(moved.x), y: Math.round(moved.y) };
      if (still) by = { ...by, [still]: 0 };
      const snapping = view.snappingFor(pointer);
      const reach = snapping === "steps" ? "steps" : { x: snapReach(view, "x"), y: snapReach(view, "y") };
      const snapped = snapping === "off" ? null : snapPlan(plan, by, reach, still);
      if (snapped) by = { x: roundTo(by.x + snapped.offset.x, 2), y: roundTo(by.y + snapped.offset.y, 2) };
      view.guides = snapped?.guides ?? [];
      const movedRect = { ...plan.moving.rect, ...translate(plan.moving.rect, by) };
      view.readout = { text: `X ${roundTo(movedRect.x, 2)}  Y ${roundTo(movedRect.y, 2)}`, rect: movedRect };
      editor.showPreview(moveWidgets(document, editor.getState().selectedIds, by), anchors && moveAnchors(anchors, by));
    },
    drop: () => editor.commit(moveWidgets(document, editor.getState().selectedIds, by), { anchors: anchors && moveAnchors(anchors, by) }),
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
  const min = definition.minSize(widget);
  const fit = (size: Size) => definition.fitToSteps?.(widget, size) ?? fitToSteps(size, min);

  view.startDrag(start, {
    cursor: cursorFor(target),
    hidesPorts: true,
    move(pointer) {
      const snapping = view.snappingFor(pointer);
      const fromCenter = pointer.ctrlKey || pointer.metaKey;
      const { rect, guides } = resizeRect(origin, handle, offsetTo(pointer), {
        min,
        fromCenter,
        keepAspect: pointer.shiftKey || definition.locksAspect === true,
        fit: snapping === "steps" ? fit : undefined,
        others: snapping === "guides" ? others : [],
        reach: snapReach(view),
      });
      const isUnchanged = equalRect(rect, origin);
      resized = isUnchanged ? document : withSize(document, placed, rect, snapping === "steps", fromCenter);
      view.guides = guides;
      editor.showPreview(resized, anchors);
      const shownRect = editor.layout.placed.get(widget.id)?.rect ?? rect;
      view.readout = { text: `${roundTo(rect.width, 2)} × ${roundTo(rect.height, 2)}`, rect: shownRect };
    },
    drop: () => editor.commit(resized, { anchors }),
  });
}

function withSize(document: SchematicDocument, before: PlacedWidget, rect: Rect, isOnSteps: boolean, fromCenter: boolean): SchematicDocument {
  const { widget } = before;
  let resized = { ...widget, ...rect, ...(isOnSteps && definitionOf(widget.kind).fitToSteps?.(widget, rect)) } as Widget;
  if (isOnSteps && fromCenter && widget.kind === "symbol") {
    const from = anchorOf({ widget: resized, rect });
    const to = anchorOf(before);
    resized = { ...resized, x: rect.x + to.x - from.x, y: rect.y + to.y - from.y };
  }
  const widgets = mapChanged(document.widgets, (w) => (w.id === widget.id ? resized : w));
  return { ...document, widgets, connections: keepEnds(document.connections, new Map([[widget.id, before]]), placeWidgets([resized])) };
}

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
      const id = clicked && bodyId(clicked);
      if (id) editor.select(toggled(before, id), { openProperties: true });
    },
    cancel: () => editor.select(before),
  });
}

function startConnecting(
  view: CanvasView,
  start: PointerInput,
  anchor: ConnectionEnd,
  { edited, click }: { readonly edited?: Draft["edited"]; readonly click?: () => void } = {},
) {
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
      const snapping = view.snappingFor(pointer);
      const widgets = drawingOrder(editor).flatMap(({ id }) => layout.placed.get(id) ?? []);
      draft = { ...draft, pointer: view.toCanvas(pointer), target: null };
      const target = findTarget({ draft, widgets, connections, layout, otherRoutes, scale, snapping });
      const aligned = alignDraft({ ...draft, target }, snapping === "guides" ? otherRoutes : [], snapping === "off" ? 0 : SCREEN.alignSnap / scale);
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
    click,
  });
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
      const snapping = view.snappingFor(pointer);
      const reach = snapping === "off" ? 0 : snapReach(view);
      const position = route[segment.index][across] + offsetTo(pointer)[across];
      const { waypoints, guides } = dragSegment(route, segment.index, position, snapping === "steps" ? "steps" : reach, surroundings);
      const change = { waypoints: waypoints.length > 0 ? waypoints : undefined };
      reshaped = { ...document, connections: mapChanged(document.connections, (c) => (c.id === connection.id ? { ...c, ...change } : c)) };
      view.guides = guides;
      editor.showPreview(reshaped, anchors);
    },
    drop: () => editor.commit(reshaped, { anchors }),
  });
  view.draggedSegment = segment.index;
}

// Tells whether an item was double clicked, to rename it.
export function doubleClick(view: CanvasView, pointer: PointerInput & { readonly button: number }): boolean {
  const { editor } = view;
  if (!editor.getState().isEditing || pointer.button !== 0 || view.isPanning) return false;
  const point = view.toCanvas(pointer);
  const { scale } = view.viewport;
  if (segmentTargetAt(editor, point, scale)?.connection.waypoints) {
    editor.resetSelectedPaths();
    return false;
  }
  const id = bodyId(bodyAt(editor, point, scale));
  if (!id) return false;
  editor.select(new Set([id]), { openProperties: true });
  return true;
}

export function selectForMenu(view: CanvasView, point: Point) {
  const { editor } = view;
  const id = bodyId(bodyAt(editor, point, view.viewport.scale));
  if (!id) editor.select(new Set());
  else if (!editor.getState().selectedIds.has(id)) editor.select(new Set([id]));
}

const bodyId = (body: ReturnType<typeof bodyAt>) => (body.kind === "widget" ? body.widget.id : body.kind === "connection" ? body.connection.id : null);

const touchesRect = (route: readonly Point[], rect: Rect) => lineCrossesRect(route, growRect(rect, 1e-6));

const visibleRoutes = (view: CanvasView, exceptId?: string): (readonly Point[])[] =>
  [...view.editor.layout.routes].filter(([id, route]) => id !== exceptId && touchesRect(route, view.visible)).map(([, route]) => route);
