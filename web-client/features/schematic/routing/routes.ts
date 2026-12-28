import { isTap, type Connection } from "../model/connection.ts";
import { mapChanged } from "../model/document.ts";
import {
  axisOfDirection,
  boundsOf,
  growRect,
  isStrictlyInside,
  lineCrossesRect,
  otherAxis,
  pointOn,
  rectsIntersect,
  sameRect,
  someSegment,
  unionRects,
  type Point,
  type Rect,
} from "../model/geometry.ts";
import { attachEnd, type AttachedEnd, type Placement, type RouteEnd, type Routes } from "../model/ports.ts";
import { anchoredT, type JunctionAnchors } from "./junctions.ts";
import { MIN_STUB, TOUCH, along, routeBetween, simplify, type Route } from "./router.ts";

const PUSHED_STUB = 6;

interface KeptRoute extends Route {
  readonly from: RouteEnd;
  readonly to: RouteEnd;
  readonly waypoints: readonly Point[] | undefined;
}

let last: { readonly widgetRects: readonly Rect[]; readonly routes: ReadonlyMap<string, KeptRoute> } = { widgetRects: [], routes: new Map() };

function changedRects(widgetRects: readonly Rect[]): readonly Rect[] | null {
  if (widgetRects.length !== last.widgetRects.length) return null;
  return widgetRects.flatMap((rect, i) => {
    const before = last.widgetRects[i];
    return rect.x === before.x && rect.y === before.y && rect.width === before.width && rect.height === before.height ? [] : [before, rect];
  });
}

const isSamePoint = (a: Point, b: Point) => a.x === b.x && a.y === b.y;
const isSameEnd = (a: RouteEnd, b: RouteEnd) =>
  isSamePoint(a.point, b.point) &&
  isSamePoint(a.out, b.out) &&
  isSamePoint(a.edge, b.edge) &&
  isSamePoint(a.rect, b.rect) &&
  a.rect.width === b.rect.width &&
  a.rect.height === b.rect.height;

export function resolveRoutes(connections: readonly Connection[], placed: Placement, anchors?: JunctionAnchors): Routes {
  const routes = new Map<string, readonly Point[]>();
  const byId = new Map(connections.map((c) => [c.id, c]));
  const widgetRects = Array.from(placed.values(), (p) => p.rect);
  const changed = changedRects(widgetRects);
  const kept = new Map<string, KeptRoute>();

  const resolve = (connection: Connection): void => {
    if (routes.has(connection.id)) return;
    routes.set(connection.id, []);
    for (const end of [connection.from, connection.to]) {
      const parent = isTap(end) && byId.get(end.connectionId);
      if (parent) resolve(parent);
    }
    const { from, to } = anchoredEnds(connection, routes, anchors);
    const start = attachEnd(from, { placed, routes }),
      end = attachEnd(to, { placed, routes });
    if (!start || !end) return;
    const { waypoints } = connection;
    const [routeFrom, routeTo] = facingEnds(start, end, waypoints);
    const previous = last.routes.get(connection.id);
    const isCurrent =
      previous !== undefined &&
      changed !== null &&
      previous.waypoints === waypoints &&
      isSameEnd(previous.from, routeFrom) &&
      isSameEnd(previous.to, routeTo) &&
      !changed.some((rect) => rectsIntersect(rect, previous.reach));
    const route = isCurrent ? previous : { ...routeEnds(routeFrom, routeTo, waypoints, widgetRects), from: routeFrom, to: routeTo, waypoints };
    kept.set(connection.id, route);
    routes.set(connection.id, route.line);
  };

  connections.forEach(resolve);
  last = { widgetRects, routes: kept };
  return routes;
}

export function routeConnection(
  start: AttachedEnd,
  end: AttachedEnd,
  waypoints: readonly Point[] | undefined,
  widgetRects: readonly Rect[],
): readonly Point[] {
  return routeEnds(...facingEnds(start, end, waypoints), waypoints, widgetRects).line;
}

const facingEnds = (start: AttachedEnd, end: AttachedEnd, waypoints: readonly Point[] = []): [from: RouteEnd, to: RouteEnd] => [
  start.facing(waypoints[0] ?? end.point),
  end.facing(waypoints[waypoints.length - 1] ?? start.point),
];

function routeEnds(from: RouteEnd, to: RouteEnd, waypoints: readonly Point[] = [], widgetRects: readonly Rect[]): Route {
  if (waypoints.length === 0) return routeBetween(from, to, widgetRects);
  const reach = growRect(boundsOf([from.point, from.edge, to.point, to.edge, ...waypoints])!, PUSHED_STUB);
  const line = routeThrough(from, to, waypoints, widgetRects);
  if (line) return { line, reach };
  const automatic = routeBetween(from, to, widgetRects);
  return { line: automatic.line, reach: unionRects([reach, automatic.reach])! };
}

function anchoredEnds(connection: Connection, routes: Routes, anchors?: JunctionAnchors): Pick<Connection, "from" | "to"> {
  const correct = (side: "from" | "to") => {
    const end = connection[side];
    if (!isTap(end)) return end;
    const t = anchoredT(end.t, anchors?.get(connection.id)?.[side], routes.get(end.connectionId) ?? []);
    return Math.abs(t - end.t) < 1e-4 ? end : { ...end, t };
  };
  return { from: correct("from"), to: correct("to") };
}

export function applyAnchors(connections: readonly Connection[], placed: Placement, anchors: JunctionAnchors): readonly Connection[] {
  if (anchors.size === 0) return connections;
  const routes = resolveRoutes(connections, placed, anchors);
  return mapChanged(connections, (connection) => {
    const { from, to } = anchoredEnds(connection, routes, anchors);
    return from === connection.from && to === connection.to ? connection : { ...connection, from, to };
  });
}

function routeThrough(from: RouteEnd, to: RouteEnd, waypoints: readonly Point[], widgetRects: readonly Rect[]): Point[] | null {
  const startAxis = axisOfDirection(from.out),
    endAxis = axisOfDirection(to.out);
  if (waypoints.length === 1 && startAxis === endAxis) return null;

  const corners = [...waypoints];
  const last = corners.length - 1;
  corners[0] = pointOn(startAxis, (last === 0 ? to.point : corners[0])[startAxis], from.point[otherAxis(startAxis)]);
  if (last > 0) {
    corners[last] = pointOn(endAxis, corners[last][endAxis], to.point[otherAxis(endAxis)]);
    pushOut(corners, 0, 1, from);
    pushOut(corners, last, last - 1, to);
  }
  const points = [from.point, ...corners, to.point];
  const isDiagonal = someSegment(points, (a, b) => Math.abs(a.x - b.x) > 0.75 && Math.abs(a.y - b.y) > 0.75);
  const route = simplify(points);
  if (route.length < 2) return null;
  return isDiagonal || isBlocked(route, from, to, widgetRects) ? null : route;
}

function pushOut(corners: Point[], corner: number, next: number, { edge, out }: RouteEnd) {
  if (along(edge, corners[corner], out) >= MIN_STUB) return;
  const axis = axisOfDirection(out);
  const position = edge[axis] + out[axis] * PUSHED_STUB;
  for (const i of [corner, next]) corners[i] = { ...corners[i], [axis]: position };
}

function isBlocked(route: readonly Point[], from: RouteEnd, to: RouteEnd, widgetRects: readonly Rect[]): boolean {
  const line = [...route];
  if (leavesCleanly(from, line[1])) line[0] = from.edge;
  if (leavesCleanly(to, line[line.length - 2])) line[line.length - 1] = to.edge;
  return widgetRects.some((r) => {
    const coversEnd = isStrictlyInside(from.edge, r) || isStrictlyInside(to.edge, r);
    return (!coversEnd || sameRect(r, from.rect) || sameRect(r, to.rect)) && lineCrossesRect(line, growRect(r, -TOUCH));
  });
}

function leavesCleanly({ edge, out }: RouteEnd, next: Point): boolean {
  const axis = axisOfDirection(out),
    cross = otherAxis(axis);
  return Math.abs(next[cross] - edge[cross]) <= 0.75 && (next[axis] - edge[axis]) * out[axis] >= -0.25;
}
