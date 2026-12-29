import { clamp, roundTo } from "../../../lib/values.ts";
import { definitionOf, rectOf, type Widget } from "../widgets/registry.ts";
import { isTap, sameEnd, type Connection, type ConnectionEnd, type TapEnd, type WidgetEnd } from "./connection.ts";
import {
  LENGTH,
  OUTWARD,
  SIDES,
  axisOfDirection,
  distance,
  otherAxis,
  pointAlongLine,
  pointOn,
  type Axis,
  type Point,
  type Rect,
  type Side,
} from "./geometry.ts";

export interface PlacedWidget {
  readonly widget: Widget;
  readonly rect: Rect;
}
export type Placement = ReadonlyMap<string, PlacedWidget>;
export type Routes = ReadonlyMap<string, readonly Point[]>;

export interface Layout {
  readonly placed: Placement;
  readonly routes: Routes;
}

export const placeWidgets = (widgets: readonly Widget[]): Placement =>
  new Map(widgets.map((widget) => [widget.id, { widget, rect: rectOf(widget) }]));

export const axisAlong = (side: Side): Axis => otherAxis(axisOfDirection(OUTWARD[side]));

export const defaultPortT = (widget: Widget, side: Side) => definitionOf(widget.kind).portPosition?.(widget, side) ?? 0.5;

export const portRadius = (widget: Widget): number =>
  definitionOf(widget.kind).portRadius?.(widget) ?? ("borderRadius" in widget ? widget.borderRadius : 0);

export function widgetEnd(widget: Widget, side: Side, t: number | undefined): WidgetEnd {
  if (t === undefined) return { widgetId: widget.id, side };
  const rounded = clamp(roundTo(t, 6), 0.001, 0.999);
  const isDefault = Math.abs(rounded - defaultPortT(widget, side)) < 1e-4;
  return isDefault ? { widgetId: widget.id, side } : { widgetId: widget.id, side, t: rounded };
}

function pointOnSide(rect: Rect, side: Side, t: number, cornerRadius = 0): Point {
  const axis = axisAlong(side),
    cross = otherAxis(axis);
  const length = rect[LENGTH[axis]];
  const radius = clamp(cornerRadius, 0, Math.min(rect.width, rect.height) / 2);
  const along = length * t;
  const intoCorner = Math.max(0, radius - along, along - (length - radius));
  const inset = radius - Math.sqrt(Math.max(0, radius ** 2 - intoCorner ** 2));
  const isStart = side === "top" || side === "left";
  return pointOn(axis, roundTo(rect[axis] + along, 2), roundTo(isStart ? rect[cross] + inset : rect[cross] + rect[LENGTH[cross]] - inset, 2));
}

export function portPoint({ widget, rect }: PlacedWidget, { side, t = defaultPortT(widget, side) }: Pick<WidgetEnd, "side" | "t">): Point {
  const point = pointOnSide(rect, side, t, portRadius(widget));
  const inset = definitionOf(widget.kind).portInset?.(widget, side) ?? 0;
  return { x: point.x - OUTWARD[side].x * inset, y: point.y - OUTWARD[side].y * inset };
}

export const pipeSides = (widget: Widget): readonly Side[] => definitionOf(widget.kind).pipeSides?.(widget) ?? SIDES;

// Where the pipes of a widget cross. It is the middle, unless the widget says otherwise.
export const flowOf = (widget: Widget): Point => ({ x: defaultPortT(widget, "top"), y: defaultPortT(widget, "left") });

// The point of a widget that lies on the grid. Symbols anchor their pipe crossing, cards anchor their left edge and
// pipe center, and boxes or charts anchor their top-left corner so every edge sits on a grid line.
export function anchorOf({ widget, rect }: PlacedWidget): Point {
  if (widget.kind === "symbol") {
    const flow = flowOf(widget);
    return { x: roundTo(rect.x + rect.width * flow.x, 3), y: roundTo(rect.y + rect.height * flow.y, 3) };
  }
  if ("fitsGrid" in widget) return { x: rect.x, y: roundTo(rect.y + rect.height / 2, 3) };
  return { x: rect.x, y: rect.y };
}

export interface RouteEnd {
  readonly point: Point;
  readonly out: Point;
  readonly edge: Point;
  readonly rect: Rect;
}

export const freeEnd = (point: Point, side: Side): RouteEnd => ({ point, out: OUTWARD[side], edge: point, rect: { ...point, width: 0, height: 0 } });

export interface AttachedEnd {
  readonly point: Point;
  readonly facing: (next: Point) => RouteEnd;
}

export function attachEnd(end: ConnectionEnd, { placed, routes }: Layout): AttachedEnd | null {
  if (isTap(end)) {
    const place = pointAlongLine(routes.get(end.connectionId) ?? [], end.t);
    if (!place) return null;
    const { point, axis } = place;
    const sideFacing = (next: Point): Side => (axis === "x" ? (next.y <= point.y ? "top" : "bottom") : next.x <= point.x ? "left" : "right");
    return { point, facing: (next) => freeEnd(point, sideFacing(next)) };
  }
  const target = placed.get(end.widgetId);
  if (!target) return null;
  const { widget, rect } = target;
  const point = portPoint(target, end);
  const edge = pointOnSide(rect, end.side, end.t ?? defaultPortT(widget, end.side));
  return { point, facing: () => ({ point, out: OUTWARD[end.side], edge, rect }) };
}

export const endPoint = (end: ConnectionEnd, layout: Layout): Point | null => attachEnd(end, layout)?.point ?? null;

export const endsOf = (connections: readonly Connection[]): ConnectionEnd[] => connections.flatMap(({ from, to }) => [from, to]);

export function widgetPorts(placed: PlacedWidget, connections: readonly Connection[]): { end: WidgetEnd; point: Point }[] {
  const ends: WidgetEnd[] = pipeSides(placed.widget).map((side) => ({ widgetId: placed.widget.id, side }));
  for (const connection of connections) {
    for (const end of [connection.from, connection.to]) {
      if (isTap(end) || end.widgetId !== placed.widget.id) continue;
      if (!ends.some((known) => sameEnd(known, end))) ends.push(end);
    }
  }
  return ends.map((end) => ({ end, point: portPoint(placed, end) }));
}

export function junctions(connections: readonly Connection[], layout: Layout): { end: TapEnd; point: Point }[] {
  const found: { end: TapEnd; point: Point }[] = [];
  for (const end of endsOf(connections).filter(isTap)) {
    const point = endPoint(end, layout);
    if (point && !found.some((known) => distance(known.point, point) < 2)) found.push({ end, point });
  }
  return found;
}
