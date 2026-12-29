import { lowestBy } from "../../../lib/values.ts";
import { sameEnd, type Connection, type TapEnd, type WidgetEnd } from "../model/connection.ts";
import { centerOf, closestOnLine, distance, growRect, pointInRect, type Point, type Rect } from "../model/geometry.ts";
import { junctions, widgetPorts, type PlacedWidget } from "../model/ports.ts";
import type { Snapping } from "../model/steps.ts";
import { SCREEN } from "../model/style.ts";
import { isInsideHollow, placeOnLine, placeOnSide, sidesAt } from "../editing/attach.ts";
import { segmentAt, type Segment } from "../editing/segments.ts";
import type { ResizeHandle } from "../editing/snapping.ts";
import type { SchematicEditor } from "../editing/editor.ts";
import { reorder } from "../model/document.ts";
import { definitionOf, type Widget } from "../widgets/registry.ts";

export type Target =
  | { readonly kind: "resize"; readonly placed: PlacedWidget; readonly handle: ResizeHandle }
  | { readonly kind: "connectionEnd"; readonly connection: Connection; readonly end: "from" | "to" }
  | { readonly kind: "segment"; readonly connection: Connection; readonly segment: Segment; readonly route: readonly Point[] }
  | { readonly kind: "port"; readonly end: WidgetEnd; readonly point: Point }
  | { readonly kind: "junction"; readonly end: TapEnd; readonly point: Point }
  | { readonly kind: "branch"; readonly connection: Connection; readonly end: TapEnd; readonly point: Point }
  | Body;

type Body =
  | { readonly kind: "widget"; readonly widget: Widget }
  | { readonly kind: "connection"; readonly connection: Connection }
  | { readonly kind: "canvas"; readonly clicked?: Body };

export function drawingOrder(editor: SchematicEditor): readonly Widget[] {
  const { isEditing, raisesSelection, selectedIds } = editor.getState();
  const { widgets } = editor.shownDocument;
  return isEditing && raisesSelection && selectedIds.size > 0 ? reorder(widgets, selectedIds, "front") : widgets;
}

function widgetAt(editor: SchematicEditor, point: Point, scale: number, ordered = drawingOrder(editor)): PlacedWidget | null {
  const { placed } = editor.layout;
  let hollow: PlacedWidget | null = null;
  for (const { id } of ordered.toReversed()) {
    const candidate = placed.get(id);
    if (!candidate || !pointInRect(point, candidate.rect)) continue;
    if (!isInsideHollow(candidate, point, scale)) return candidate;
    hollow ??= candidate;
  }
  return hollow;
}

const distanceToConnection = (editor: SchematicEditor, { id, strokeWidth }: Connection, point: Point) =>
  Math.max(0, (closestOnLine(editor.layout.routes.get(id) ?? [], point)?.distance ?? Infinity) - strokeWidth / 2);

const connectionAt = (editor: SchematicEditor, point: Point, scale: number): Connection | null =>
  lowestBy(editor.shownDocument.connections.toReversed(), (c) => distanceToConnection(editor, c, point), SCREEN.hitTolerance / scale) ?? null;

function bodyFrom(editor: SchematicEditor, placed: PlacedWidget | null, point: Point, scale: number): Body {
  const connection = !placed || isInsideHollow(placed, point, scale) ? connectionAt(editor, point, scale) : null;
  if (connection) return { kind: "connection", connection };
  return placed ? { kind: "widget", widget: placed.widget } : { kind: "canvas" };
}

export const bodyAt = (editor: SchematicEditor, point: Point, scale: number): Body => bodyFrom(editor, widgetAt(editor, point, scale), point, scale);

export const controlsOf = ({ widget, rect }: PlacedWidget) => definitionOf(widget.kind).controls?.(widget, rect) ?? [];

export type Control = ReturnType<typeof controlsOf>[number];

export function controlAt(editor: SchematicEditor, point: Point, scale: number): { readonly widgetId: string; readonly control: Control } | null {
  const placed = widgetAt(editor, point, scale);
  const control = placed && controlsOf(placed).find(({ rect }) => pointInRect(point, rect));
  return control ? { widgetId: placed.widget.id, control } : null;
}

export function reshapableConnection(editor: SchematicEditor): { connection: Connection; route: readonly Point[] } | null {
  const { selectedIds } = editor.getState();
  if (selectedIds.size !== 1) return null;
  const [connection] = editor.selectedConnections;
  const route = connection ? (editor.layout.routes.get(connection.id) ?? []) : [];
  return route.length >= 2 ? { connection, route } : null;
}

export function segmentTargetAt(editor: SchematicEditor, point: Point, scale: number): Extract<Target, { kind: "segment" }> | null {
  const single = reshapableConnection(editor);
  const segment = single && segmentAt(single.route, point, scale, single.connection.strokeWidth);
  if (!segment) return null;
  const closest = connectionAt(editor, point, scale);
  const isCloser = closest && distanceToConnection(editor, closest, point) < distanceToConnection(editor, single.connection, point) - 0.5 / scale;
  return isCloser ? null : { kind: "segment", ...single, segment };
}

function connectionEndAt(editor: SchematicEditor, point: Point, scale: number): Target | null {
  const single = reshapableConnection(editor);
  if (!single) return null;
  const { connection, route } = single;
  const toStart = distance(point, route[0]),
    toEnd = distance(point, route[route.length - 1]);
  if (Math.min(toStart, toEnd) > SCREEN.portHit / scale) return null;
  return { kind: "connectionEnd", connection, end: toStart <= toEnd ? "from" : "to" };
}

const cornerOf = (rect: Rect, handle: ResizeHandle): Point => {
  const center = centerOf(rect);
  return { x: center.x + (handle.x * rect.width) / 2, y: center.y + (handle.y * rect.height) / 2 };
};

function resizeAt(editor: SchematicEditor, point: Point, scale: number): Extract<Target, { kind: "resize" }> | null {
  const { selectedWidgets } = editor;
  const placed = selectedWidgets.length === 1 ? editor.layout.placed.get(selectedWidgets[0].id) : undefined;
  if (!placed) return null;
  const { rect } = placed;
  const right = rect.x + rect.width,
    bottom = rect.y + rect.height;
  const corner = SCREEN.resizeCornerHit / 2 / scale,
    edge = SCREEN.resizeEdgeHit / 2 / scale;
  const near = (a: number, b: number, reach: number) => Math.abs(a - b) <= reach;
  const side = (value: number, start: number, end: number, reach: number) => (near(value, end, reach) ? 1 : near(value, start, reach) ? -1 : 0);

  const x = side(point.x, rect.x, right, corner),
    y = side(point.y, rect.y, bottom, corner);
  if (x !== 0 && y !== 0) return { kind: "resize", placed, handle: { x, y } };
  if (definitionOf(placed.widget.kind).locksAspect) return null;
  if (!pointInRect(point, growRect(rect, edge))) return null;
  const edgeX = point.y >= rect.y && point.y <= bottom ? side(point.x, rect.x, right, edge) : 0;
  if (edgeX !== 0) return { kind: "resize", placed, handle: { x: edgeX, y: 0 } };
  const edgeY = point.x >= rect.x && point.x <= right ? side(point.y, rect.y, bottom, edge) : 0;
  return edgeY !== 0 ? { kind: "resize", placed, handle: { x: 0, y: edgeY } } : null;
}

export interface Hover {
  readonly target: Target;
  readonly widgetId: string | null;
}

// The place where a line starts when the user presses here.
function portAt(editor: SchematicEditor, point: Point, scale: number, snapping: Snapping, ordered: readonly Widget[]) {
  const { layout, shownDocument } = editor;
  const { connections } = shownDocument;
  const widgets = ordered.flatMap(({ id }) => layout.placed.get(id) ?? []);
  const [near] = sidesAt(widgets, point, scale, SCREEN.sideHit / scale).sides;
  // Further from the widget, a line under the pointer comes first.
  if (!near || (near.beyond > SCREEN.sideDepth / scale && connectionAt(editor, point, scale))) return null;
  const port = placeOnSide(near.placed, near.side, point, { connections, otherRoutes: [], scale, snapping });
  const isShown = widgetPorts(near.placed, connections).some(({ end }) => sameEnd(end, port.end));
  return { port, isOnDot: isShown && distance(point, port.point) <= SCREEN.portHit / scale };
}

export function pick(
  editor: SchematicEditor,
  point: Point,
  scale: number,
  { shiftKey, ctrlKey, metaKey }: { readonly shiftKey: boolean; readonly ctrlKey: boolean; readonly metaKey: boolean },
  snapping: Snapping,
): Hover {
  const { layout, shownDocument } = editor;
  const { connections } = shownDocument;
  const { selectedIds } = editor.getState();
  const isAdding = ctrlKey || metaKey;

  const ordered = drawingOrder(editor);
  const below = widgetAt(editor, point, scale, ordered);
  const near = portAt(editor, point, scale, snapping, ordered);
  const widgetId = near?.port.end.widgetId ?? below?.widget.id ?? null;
  const body = bodyFrom(editor, below, point, scale);
  const resize = resizeAt(editor, point, scale);

  const findTarget = (): Target => {
    if (resize && (shiftKey || isAdding)) return resize;
    if (shiftKey) {
      const isDraggable =
        body.kind === "widget" && below && (!isInsideHollow(below, point, scale) || selectedIds.has(body.widget.id));
      return isDraggable ? body : { kind: "canvas", clicked: body };
    }
    const connectionEnd = connectionEndAt(editor, point, scale);
    if (connectionEnd) return connectionEnd;
    const junction = lowestBy(junctions(connections, layout), (place) => distance(point, place.point), SCREEN.portHit / scale);
    const segment = junction ? null : segmentTargetAt(editor, point, scale);
    if (segment) return segment;
    if (near) {
      const { port, isOnDot } = near;
      const isResizing = resize?.placed.widget.id === port.end.widgetId;
      const isCorner = isResizing && resize.handle.x !== 0 && resize.handle.y !== 0;
      const isCornerCloser = isCorner && distance(point, cornerOf(resize.placed.rect, resize.handle)) < distance(point, port.point);
      return isCornerCloser || (isResizing && !isOnDot) ? resize : { kind: "port", ...port };
    }
    if (junction) return { kind: "junction", ...junction };
    if (resize) return resize;
    if (body.kind !== "connection" || isAdding || selectedIds.has(body.connection.id)) return body;
    const route = layout.routes.get(body.connection.id) ?? [];
    const place = placeOnLine(body.connection.id, route, point, { scale, snapping });
    return place ? { ...body, kind: "branch", ...place } : body;
  };
  return { target: findTarget(), widgetId };
}

export function cursorFor(target: Target): string {
  switch (target.kind) {
    case "resize": {
      const { x, y } = target.handle;
      if (x === 0) return "ns-resize";
      if (y === 0) return "ew-resize";
      return x === y ? "nwse-resize" : "nesw-resize";
    }
    case "connectionEnd":
    case "port":
    case "junction":
      return "crosshair";
    case "segment":
      return target.segment.axis === "x" ? "ns-resize" : "ew-resize";
    case "branch":
    case "connection":
      return "pointer";
    case "widget":
      return "";
    case "canvas":
      return target.clicked ? "crosshair" : "";
  }
}
