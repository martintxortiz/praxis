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
import { attachEnd, type Placement, type RouteEnd, type Routes } from "../model/ports.ts";
import { anchoredT, type JunctionAnchors } from "./junctions.ts";
import { TOUCH, routeBetween, simplify } from "./router.ts";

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
    const { waypoints = [] } = connection;
    const startEnd = start.facing(waypoints[0] ?? end.point);
    const endEnd = end.facing(waypoints[waypoints.length - 1] ?? start.point);
    routes.set(connection.id, routeThrough(startEnd, endEnd, waypoints, widgetRects) ?? routeBetween(startEnd, endEnd, widgetRects));
  };

  connections.forEach(resolve);
  return routes;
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
  if (last > 0) corners[last] = pointOn(endAxis, corners[last][endAxis], to.point[otherAxis(endAxis)]);
  const points = [from.point, ...corners, to.point];
  const isDiagonal = someSegment(points, (a, b) => Math.abs(a.x - b.x) > 0.75 && Math.abs(a.y - b.y) > 0.75);
  const route = simplify(points);
  return isDiagonal || isBlocked(route, from, to, widgetRects) ? null : route;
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
