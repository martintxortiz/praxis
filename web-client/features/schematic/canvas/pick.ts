import { lowestBy } from "../../../lib/values.ts";
import type { Connection, TapEnd, WidgetEnd } from "../model/connection.ts";
import { centerOf, closestOnLine, distance, growRect, pointInRect, type Point, type Rect } from "../model/geometry.ts";
import { junctions, widgetPorts, type PlacedWidget } from "../model/ports.ts";
import { SCREEN } from "../model/style.ts";
import { segmentAt, type Segment } from "../editing/segments.ts";
import type { ResizeHandle } from "../editing/snapping.ts";
import type { SchematicEditor } from "../editing/editor.ts";
import { reorder } from "../model/document.ts";
import { isInsideHollowBox } from "../widgets/box.ts";
import { definitionOf, type Widget } from "../widgets/registry.ts";

/** Working out what is under the pointer. */

/** What pressing the mouse button would act on. */
export type Target =
  | { readonly kind: "resize"; readonly placed: PlacedWidget; readonly handle: ResizeHandle }
  | { readonly kind: "connectionEnd"; readonly connection: Connection; readonly end: "from" | "to" }
  | { readonly kind: "segment"; readonly connection: Connection; readonly segment: Segment; readonly route: readonly Point[] }
  | { readonly kind: "port"; readonly end: WidgetEnd; readonly point: Point }
  | { readonly kind: "junction"; readonly end: TapEnd; readonly point: Point }
  | Body;

type Body =
  | { readonly kind: "widget"; readonly widget: Widget }
  | { readonly kind: "connection"; readonly connection: Connection }
  /** Empty canvas. With Shift, which sets `clicked`, dragging draws a selection box and clicking selects what was clicked. */
  | { readonly kind: "canvas"; readonly clicked?: Body };

/** Every widget in the order it is drawn, with the selection in front while editing. */
export function drawingOrder(editor: SchematicEditor): readonly Widget[] {
  const { isEditing, raisesSelection, selectedIds } = editor.getState();
  const { widgets } = editor.shownDocument;
  return isEditing && raisesSelection && selectedIds.size > 0 ? reorder(widgets, selectedIds, "front") : widgets;
}

const isInsideHollow = ({ widget, rect }: PlacedWidget, point: Point, tolerance: number) =>
  widget.kind === "box" && isInsideHollowBox(widget, rect, point, tolerance);

/** The front widget at this point. Unfilled boxes only count when there is nothing else inside them. */
function widgetAt(editor: SchematicEditor, point: Point, scale: number): PlacedWidget | null {
  const { placed } = editor.layout;
  let hollow: PlacedWidget | null = null;
  for (const { id } of drawingOrder(editor).toReversed()) {
    const candidate = placed.get(id);
    if (!candidate || !pointInRect(point, candidate.rect)) continue;
    if (!isInsideHollow(candidate, point, SCREEN.hitTolerance / scale)) return candidate;
    hollow ??= candidate;
  }
  return hollow;
}

/** How far the point is from the stroke of a connection, and 0 on the stroke itself. */
const distanceToConnection = (editor: SchematicEditor, { id, strokeWidth }: Connection, point: Point) =>
  Math.max(0, (closestOnLine(editor.layout.routes.get(id) ?? [], point)?.distance ?? Infinity) - strokeWidth / 2);

/** The closest connection within reach. The one in front wins when several run over each other. */
const connectionAt = (editor: SchematicEditor, point: Point, scale: number): Connection | null =>
  lowestBy(editor.shownDocument.connections.toReversed(), (c) => distanceToConnection(editor, c, point), SCREEN.hitTolerance / scale) ?? null;

/** The widget or connection at this point. Connections win over the empty inside of a box. */
export function bodyAt(editor: SchematicEditor, point: Point, scale: number): Body {
  const placed = widgetAt(editor, point, scale);
  const connection = !placed || isInsideHollow(placed, point, SCREEN.hitTolerance / scale) ? connectionAt(editor, point, scale) : null;
  if (connection) return { kind: "connection", connection };
  return placed ? { kind: "widget", widget: placed.widget } : { kind: "canvas" };
}

export const controlsOf = ({ widget, rect }: PlacedWidget) => definitionOf(widget.kind).controls?.(widget, rect) ?? [];

export type Control = ReturnType<typeof controlsOf>[number];

/** What can be pressed at this point while the schematic is not being edited. */
export function controlAt(editor: SchematicEditor, point: Point, scale: number): { readonly widgetId: string; readonly control: Control } | null {
  const placed = widgetAt(editor, point, scale);
  const control = placed && controlsOf(placed).find(({ rect }) => pointInRect(point, rect));
  return control ? { widgetId: placed.widget.id, control } : null;
}

/** The connection whose ends and segments can be dragged: the only thing selected. */
export function reshapableConnection(editor: SchematicEditor): { connection: Connection; route: readonly Point[] } | null {
  const { selectedIds } = editor.getState();
  if (selectedIds.size !== 1) return null;
  const [connection] = editor.selectedConnections;
  const route = connection ? (editor.layout.routes.get(connection.id) ?? []) : [];
  return route.length >= 2 ? { connection, route } : null;
}

/** The segment of the selected connection at this point, unless another connection is closer. */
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

/** The edge or corner of the only selected widget. Corners are easier to grab than edges. */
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
  if (!pointInRect(point, growRect(rect, edge))) return null;
  const edgeX = point.y >= rect.y && point.y <= bottom ? side(point.x, rect.x, right, edge) : 0;
  if (edgeX !== 0) return { kind: "resize", placed, handle: { x: edgeX, y: 0 } };
  const edgeY = point.x >= rect.x && point.x <= right ? side(point.y, rect.y, bottom, edge) : 0;
  return edgeY !== 0 ? { kind: "resize", placed, handle: { x: 0, y: edgeY } } : null;
}

export interface Hover {
  readonly target: Target;
  /** The widget whose ports are shown. */
  readonly widgetId: string | null;
}

/** What is under the pointer while editing. `hoveredId` keeps ports that stick out of their widget reachable. */
export function pick(
  editor: SchematicEditor,
  point: Point,
  scale: number,
  { shiftKey, altKey }: { readonly shiftKey: boolean; readonly altKey: boolean },
  hoveredId: string | null,
): Hover {
  const { layout, shownDocument } = editor;
  const { connections } = shownDocument;
  const { selectedIds } = editor.getState();
  const reach = SCREEN.portHit / scale;

  const closest = <T extends { readonly point: Point }>(places: readonly T[]) => lowestBy(places, (place) => distance(point, place.point), reach);
  const portOf = (placed: readonly PlacedWidget[]) => closest(placed.flatMap((p) => widgetPorts(p, connections)));
  const shown = [...selectedIds, hoveredId ?? ""].flatMap((id) => layout.placed.get(id) ?? []);
  const below = widgetAt(editor, point, scale);
  const port = portOf(shown) ?? (below && portOf([below]));
  const widgetId = port?.end.widgetId ?? below?.widget.id ?? null;
  const body = bodyAt(editor, point, scale);
  const resize = resizeAt(editor, point, scale);

  const findTarget = (): Target => {
    if (resize && (shiftKey || altKey)) return resize;
    if (shiftKey) {
      const isDraggable =
        body.kind === "widget" && below && (!isInsideHollow(below, point, SCREEN.hitTolerance / scale) || selectedIds.has(body.widget.id));
      return isDraggable ? body : { kind: "canvas", clicked: body };
    }
    const connectionEnd = connectionEndAt(editor, point, scale);
    if (connectionEnd) return connectionEnd;
    const junction = closest(junctions(connections, layout));
    const segment = junction ? null : segmentTargetAt(editor, point, scale);
    if (segment) return segment;
    if (port) {
      const isCorner = resize && resize.handle.x !== 0 && resize.handle.y !== 0 && port.end.widgetId === resize.placed.widget.id;
      const isCornerCloser = isCorner && distance(point, cornerOf(resize.placed.rect, resize.handle)) < distance(point, port.point);
      return isCornerCloser ? resize : { kind: "port", ...port };
    }
    if (junction) return { kind: "junction", ...junction };
    return resize ?? body;
  };
  return { target: findTarget(), widgetId };
}

/** Mouse cursor for each target. An empty string is the normal arrow. */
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
    case "connection":
      return "pointer";
    case "widget":
      return "";
    case "canvas":
      return target.clicked ? "crosshair" : "";
  }
}
