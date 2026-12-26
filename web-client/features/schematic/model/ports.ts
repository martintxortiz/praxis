import { clamp, roundTo } from "../../../lib/values.ts";
import { definitionOf, rectOf, type Widget } from "../widgets/registry.ts";
import { isTap, type Connection, type ConnectionEnd, type TapEnd, type WidgetEnd } from "./connection.ts";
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

/** Ports are the places on a widget's outline where connections attach. */

export interface PlacedWidget {
  readonly widget: Widget;
  readonly rect: Rect;
}
export type Placement = ReadonlyMap<string, PlacedWidget>;
export type Routes = ReadonlyMap<string, readonly Point[]>;

/** Where everything is on the canvas right now. */
export interface Layout {
  readonly placed: Placement;
  readonly routes: Routes;
}

export const placeWidgets = (widgets: readonly Widget[]): Placement =>
  new Map(widgets.map((widget) => [widget.id, { widget, rect: rectOf(widget) }]));

/** The axis that positions along a side are measured on. */
export const axisAlong = (side: Side): Axis => otherAxis(axisOfDirection(OUTWARD[side]));

export const defaultPortT = (widget: Widget, side: Side) => definitionOf(widget.kind).portPosition?.(widget, side) ?? 0.5;

export const portRadius = (widget: Widget): number =>
  definitionOf(widget.kind).portRadius?.(widget) ?? ("borderRadius" in widget ? widget.borderRadius : 0);

/** An end at `t` along a side, leaving `t` out when it is the default port. */
export function widgetEnd(widget: Widget, side: Side, t: number | undefined): WidgetEnd {
  if (t === undefined) return { widgetId: widget.id, side };
  const rounded = clamp(roundTo(t, 4), 0.01, 0.99);
  const isDefault = Math.abs(rounded - defaultPortT(widget, side)) < 1e-4;
  return isDefault ? { widgetId: widget.id, side } : { widgetId: widget.id, side, t: rounded };
}

/** The point at `t` along a side, following rounded corners. */
export function pointOnSide(rect: Rect, side: Side, t: number, cornerRadius = 0): Point {
  const axis = axisAlong(side),
    cross = otherAxis(axis);
  const length = rect[LENGTH[axis]];
  const radius = clamp(cornerRadius, 0, Math.min(rect.width, rect.height) / 2);
  const along = length * t;
  const intoCorner = Math.max(0, radius - along, along - (length - radius));
  const inset = radius - Math.sqrt(Math.max(0, radius ** 2 - intoCorner ** 2));
  const isStart = side === "top" || side === "left";
  return pointOn(axis, rect[axis] + along, isStart ? rect[cross] + inset : rect[cross] + rect[LENGTH[cross]] - inset);
}

const portPoint = ({ widget, rect }: PlacedWidget, { side, t = defaultPortT(widget, side) }: WidgetEnd) =>
  pointOnSide(rect, side, t, portRadius(widget));

/** One end of a route: the shape it leaves, and in which direction. */
export interface RouteEnd {
  readonly point: Point;
  readonly out: Point;
  /** Where it leaves the bounding box of its widget, which is not `point` when the corners are rounded. */
  readonly edge: Point;
  /** Empty for junctions and loose ends. */
  readonly rect: Rect;
}

export const freeEnd = (point: Point, side: Side): RouteEnd => ({ point, out: OUTWARD[side], edge: point, rect: { ...point, width: 0, height: 0 } });

/** Where a connection end is. A junction leaves its line on the side that faces where the route goes next. */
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

/** The four default ports of a widget plus any other place where a connection is already attached. */
export function widgetPorts(placed: PlacedWidget, connections: readonly Connection[]): { end: WidgetEnd; point: Point }[] {
  const ends: WidgetEnd[] = SIDES.map((side) => ({ widgetId: placed.widget.id, side }));
  // Without a list of all ends, because this runs for every selected widget in every frame.
  for (const connection of connections) {
    for (const end of [connection.from, connection.to]) {
      if (isTap(end) || end.widgetId !== placed.widget.id || end.t === undefined) continue;
      const { side, t } = end;
      if (!ends.some((known) => known.side === side && known.t !== undefined && Math.abs(known.t - t) < 1e-3)) ends.push(end);
    }
  }
  return ends.map((end) => ({ end, point: portPoint(placed, end) }));
}

/** Every place where connections join, listing junctions that overlap only once. */
export function junctions(connections: readonly Connection[], layout: Layout): { end: TapEnd; point: Point }[] {
  const found: { end: TapEnd; point: Point }[] = [];
  for (const end of endsOf(connections).filter(isTap)) {
    const point = endPoint(end, layout);
    if (point && !found.some((known) => distance(known.point, point) < 2)) found.push({ end, point });
  }
  return found;
}
