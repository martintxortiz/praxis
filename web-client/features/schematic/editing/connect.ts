import { clamp, lowestBy } from "../../../lib/values.ts";
import { areJoinable, canConnect, hangsFrom, isTap, type Connection, type ConnectionEnd } from "../model/connection.ts";
import {
  AXES,
  LENGTH,
  SIDES,
  axisOf,
  closestOnLine,
  distance,
  lineLength,
  otherAxis,
  pointAlongLine,
  type Axis,
  type Point,
  type Side,
} from "../model/geometry.ts";
import { axisAlong, defaultPortT, endsOf, junctions, pointOnSide, portRadius, widgetEnd, type Layout, type PlacedWidget } from "../model/ports.ts";
import { SCREEN } from "../model/style.ts";
import { closestT } from "../routing/junctions.ts";
import { mergeGuides, routeStops, type Guide, type Stop } from "./snapping.ts";

/** Finding what a connection attaches to while the user drags one of its ends. */

/** A connection being drawn, or an existing one whose end is being moved. */
export interface Draft {
  readonly anchor: ConnectionEnd;
  readonly anchorPoint: Point;
  /** The existing connection, and which of its ends is moving. */
  readonly edited?: { readonly id: string; readonly end: "from" | "to" };
  readonly pointer: Point;
  readonly target: Target | null;
}

export interface Target {
  readonly end: ConnectionEnd;
  readonly point: Point;
}

interface Search {
  readonly draft: Draft;
  /** In drawing order: the last one is in front. */
  readonly widgets: readonly PlacedWidget[];
  readonly connections: readonly Connection[];
  readonly layout: Layout;
  /** Visible lines to align with. */
  readonly otherRoutes: readonly (readonly Point[])[];
  readonly scale: number;
  /** False while the user holds Alt to place the end freely. */
  readonly snaps: boolean;
}

/** The closest port, existing junction, or line that the dragged end can attach to. */
export function findTarget(search: Search): Target | null {
  const { pointer } = search.draft;
  const port = findPort(search);
  const junction = findJunction(search);
  if (junction && (!port || distance(pointer, junction.point) < distance(pointer, port.point))) return junction;
  return port ?? findLine(search);
}

const isAllowed = ({ draft, connections }: Search, end: ConnectionEnd) => canConnect(draft.anchor, end, connections, draft.edited?.id);

/** A side of a widget, and the free position on it closest to the pointer. */
interface NearbySide {
  readonly placed: PlacedWidget;
  readonly side: Side;
  /** Ends keep this far from the corners. */
  readonly minT: number;
  readonly freeT: number;
  readonly free: Point;
}

function nearbySide(placed: PlacedWidget, side: Side, pointer: Point): NearbySide[] {
  const { widget, rect } = placed;
  const axis = axisAlong(side);
  const length = rect[LENGTH[axis]];
  if (length <= 2) return [];
  const radius = portRadius(widget);
  const cornerCut = Math.min(radius, rect.width / 2, rect.height / 2) * (1 - Math.SQRT1_2);
  const minT = Math.min(0.49, Math.max(Math.min(0.1, 4 / length), cornerCut / length));
  const freeT = clamp((pointer[axis] - rect[axis]) / length, minT, 1 - minT);
  return [{ placed, side, minT, freeT, free: pointOnSide(rect, side, freeT, radius) }];
}

function findPort(search: Search): Target | null {
  const { draft, widgets, scale } = search;
  const { anchor, anchorPoint, pointer } = draft;
  const reach = SCREEN.portSnap / scale;
  const distanceTo = ({ free }: NearbySide) => distance(pointer, free);
  const nearby = widgets
    .toReversed()
    .flatMap((placed) => SIDES.flatMap((side) => nearbySide(placed, side, pointer)))
    .filter((side) => distanceTo(side) <= reach)
    .sort((a, b) => distanceTo(a) - distanceTo(b));

  for (const candidate of nearby) {
    const { placed, side } = candidate;
    const { widget, rect } = placed;
    const end = widgetEnd(widget, side, preferredT(search, candidate));
    const point = pointOnSide(rect, side, end.t ?? defaultPortT(widget, side), portRadius(widget));
    const isSameSide = !isTap(anchor) && anchor.widgetId === widget.id && anchor.side === side;
    const isTooClose = isSameSide && distance(point, anchorPoint) < Math.max(20, reach * 1.5);
    if (!isTooClose && isAllowed(search, end)) return { end, point };
  }
  return null;
}

/** Where on the side to attach: straight across from the other end, a port in use, another line, the default port, or freely. */
function preferredT({ draft, connections, otherRoutes, scale, snaps }: Search, { placed, side, minT, freeT, free }: NearbySide): number {
  if (!snaps) return freeT;
  const { widget, rect } = placed;
  const axis = axisAlong(side);
  const length = rect[LENGTH[axis]];
  const reach = SCREEN.alignSnap / scale;

  const alignedT = (stops: readonly Pick<Stop, "position">[]): number | undefined => {
    const positions = stops.map((stop) => (stop.position - rect[axis]) / length).filter((t) => t >= minT && t <= 1 - minT);
    return lowestBy(positions, (t) => Math.abs(rect[axis] + length * t - free[axis]), reach);
  };
  const usedT = () => {
    const used = endsOf(connections).flatMap((end) => (!isTap(end) && end.widgetId === widget.id && end.side === side ? (end.t ?? []) : []));
    return lowestBy(used, (t) => distance(free, pointOnSide(rect, side, t, portRadius(widget))), reach);
  };
  const defaultT = defaultPortT(widget, side);
  const isNearDefault = Math.abs(free[axis] - (rect[axis] + length * defaultT)) <= Math.min(SCREEN.centerSnap / scale, length / 4);
  return (
    alignedT([{ position: draft.anchorPoint[axis] }]) ?? usedT() ?? alignedT(routeStops(otherRoutes, axis)) ?? (isNearDefault ? defaultT : freeT)
  );
}

function findJunction(search: Search): Target | null {
  const { draft, connections, layout, scale } = search;
  const allowed = junctions(connections, layout).filter(({ end }) => isAllowed(search, end));
  return lowestBy(allowed, ({ point }) => distance(draft.pointer, point), SCREEN.portSnap / scale) ?? null;
}

function findLine({ draft, connections, layout, scale, snaps }: Search): Target | null {
  const { anchor, anchorPoint, pointer, edited } = draft;
  const lines = connections.toReversed().flatMap(({ id }) => {
    const route = layout.routes.get(id) ?? [];
    const closest = closestOnLine(route, pointer);
    if (!closest || lineLength(route) <= 4) return [];
    if (hangsFrom(id, edited?.id, connections) || !areJoinable(anchor, { connectionId: id, t: 0.5 })) return [];
    return [{ id, route, closest }];
  });
  const line = lowestBy(lines, ({ closest }) => closest.distance, SCREEN.tapSnap / scale);
  if (!line) return null;

  // Meet the line straight across from the other end when that is close.
  const { a, b, point } = line.closest;
  const axis = axisOf(a, b);
  const across = anchorPoint[axis];
  const alignReach = snaps ? SCREEN.alignSnap / scale : 0;
  const isAligned = Math.abs(point[axis] - across) <= alignReach && across >= Math.min(a[axis], b[axis]) && across <= Math.max(a[axis], b[axis]);
  const t = closestT(line.route, isAligned ? { ...point, [axis]: across } : point);
  const place = pointAlongLine(line.route, t);
  return place && { end: { connectionId: line.id, t }, point: place.point };
}

/** Lines up a loose end with the end it started from, and shows what the end is aligned with. */
export function alignDraft(
  { anchorPoint, pointer, target }: Draft,
  otherRoutes: readonly (readonly Point[])[],
  reach: number,
): { pointer: Point; guides: Guide[] } {
  const guideFromAnchor = (axis: Axis, to: Point): Guide => ({
    axis,
    position: anchorPoint[axis],
    anchors: [anchorPoint[otherAxis(axis)], to[otherAxis(axis)]],
  });
  const isAligned = (point: Point, axis: Axis, tolerance: number, minLength: number) =>
    Math.abs(point[axis] - anchorPoint[axis]) <= tolerance && Math.abs(point[otherAxis(axis)] - anchorPoint[otherAxis(axis)]) > minLength;

  if (!target) {
    const axis = reach > 0 ? AXES.find((a) => isAligned(pointer, a, reach, 2)) : undefined;
    if (!axis) return { pointer, guides: [] };
    const aligned = { ...pointer, [axis]: anchorPoint[axis] };
    return { pointer: aligned, guides: mergeGuides([guideFromAnchor(axis, aligned)]) };
  }

  const { point } = target;
  const guides = AXES.flatMap((axis) => {
    const cross = otherAxis(axis);
    const found = isAligned(point, axis, 0.5, 1) ? [guideFromAnchor(axis, point)] : [];
    if (reach <= 0) return found;
    const anchors = routeStops(otherRoutes, axis)
      .filter((stop) => Math.abs(stop.position - point[axis]) <= 0.6)
      .flatMap((stop) => stop.anchors.filter((a) => Math.abs(a - point[cross]) > 1));
    return anchors.length > 0 ? [...found, { axis, position: point[axis], anchors: [point[cross], ...anchors] }] : found;
  });
  return { pointer: point, guides: mergeGuides(guides) };
}
