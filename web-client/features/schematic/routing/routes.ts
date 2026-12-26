import { isTap, type Connection } from "../model/connection.ts";
import { mapChanged } from "../model/document.ts";
import {
  axisOfDirection,
  growRect,
  isStrictlyInside,
  lineCrossesRect,
  otherAxis,
  pointOn,
  sameRect,
  someSegment,
  type Point,
  type Rect,
} from "../model/geometry.ts";
import { attachEnd, type AttachedEnd, type Placement, type RouteEnd, type Routes } from "../model/ports.ts";
import { anchoredT, type JunctionAnchors } from "./junctions.ts";
import { MIN_STUB, TOUCH, along, routeBetween, simplify } from "./router.ts";

/** When a widget moves past the first corner of its line, the corner is kept this far in front of it. */
const PUSHED_STUB = 6;

/** Works out the line of every connection. `anchors` keeps junctions in place while other things move. */
export function resolveRoutes(connections: readonly Connection[], placed: Placement, anchors?: JunctionAnchors): Routes {
  const routes = new Map<string, readonly Point[]>();
  const byId = new Map(connections.map((c) => [c.id, c]));
  const widgetRects = Array.from(placed.values(), (p) => p.rect);

  const resolve = (connection: Connection): void => {
    if (routes.has(connection.id)) return;
    routes.set(connection.id, []); // Stops loops, and is the answer when an end is missing.
    for (const end of [connection.from, connection.to]) {
      const parent = isTap(end) && byId.get(end.connectionId);
      if (parent) resolve(parent);
    }
    const { from, to } = anchoredEnds(connection, routes, anchors);
    const start = attachEnd(from, { placed, routes }),
      end = attachEnd(to, { placed, routes });
    if (!start || !end) return;
    routes.set(connection.id, routeConnection(start, end, connection.waypoints, widgetRects));
  };

  connections.forEach(resolve);
  return routes;
}

/** The line between two ends: through the corners placed by hand if it can, otherwise the automatic route. */
export function routeConnection(
  start: AttachedEnd,
  end: AttachedEnd,
  waypoints: readonly Point[] = [],
  widgetRects: readonly Rect[],
): readonly Point[] {
  const from = start.facing(waypoints[0] ?? end.point),
    to = end.facing(waypoints[waypoints.length - 1] ?? start.point);
  return routeThrough(from, to, waypoints, widgetRects) ?? routeBetween(from, to, widgetRects);
}

/** The ends of a connection, with its junctions put back where their anchors say. */
function anchoredEnds(connection: Connection, routes: Routes, anchors?: JunctionAnchors): Pick<Connection, "from" | "to"> {
  const correct = (side: "from" | "to") => {
    const end = connection[side];
    if (!isTap(end)) return end;
    const t = anchoredT(end.t, anchors?.get(connection.id)?.[side], routes.get(end.connectionId) ?? []);
    return Math.abs(t - end.t) < 1e-4 ? end : { ...end, t };
  };
  return { from: correct("from"), to: correct("to") };
}

/** Saves the corrected junction positions in the connections. */
export function applyAnchors(connections: readonly Connection[], placed: Placement, anchors: JunctionAnchors): readonly Connection[] {
  if (anchors.size === 0) return connections;
  const routes = resolveRoutes(connections, placed, anchors);
  return mapChanged(connections, (connection) => {
    const { from, to } = anchoredEnds(connection, routes, anchors);
    return from === connection.from && to === connection.to ? connection : { ...connection, from, to };
  });
}

/** Follows the hand-placed corners. Null when there are none, or when they no longer lead somewhere sensible. */
function routeThrough(from: RouteEnd, to: RouteEnd, waypoints: readonly Point[], widgetRects: readonly Rect[]): Point[] | null {
  if (waypoints.length === 0) return null;
  const startAxis = axisOfDirection(from.out),
    endAxis = axisOfDirection(to.out);
  if (waypoints.length === 1 && startAxis === endAxis) return null;

  // The first and last corner move along, so that they stay in line with the ends.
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
  if (route.length < 2) return null; // Both ends are in the same place.
  return isDiagonal || isBlocked(route, from, to, widgetRects) ? null : route;
}

/** Moves the corner next to an end, and the one after it, back in front of the end when the end has moved past them. */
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

/** Ports on rounded corners lie inside the widget's box. That is fine as long as the line heads straight out. */
function leavesCleanly({ edge, out }: RouteEnd, next: Point): boolean {
  const axis = axisOfDirection(out),
    cross = otherAxis(axis);
  return Math.abs(next[cross] - edge[cross]) <= 0.75 && (next[axis] - edge[axis]) * out[axis] >= -0.25;
}
