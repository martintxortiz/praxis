import { lowestBy } from "../../../lib/values.ts";
import {
  LENGTH,
  axisOf,
  axisOfDirection,
  centerOf,
  distance,
  growRect,
  isNonEmptyRect,
  isStrictlyInside,
  lineCrossesRect,
  middleOf,
  otherAxis,
  pointOn,
  rectsIntersect,
  sameRect,
  unionRects,
  type Axis,
  type Point,
  type Rect,
} from "../model/geometry.ts";
import { freeEnd, type RouteEnd } from "../model/ports.ts";
import { CLEARANCE, findGridPath } from "./grid-search.ts";

/**
 * Draws connections as horizontal and vertical lines around the widgets in between.
 * Simple shapes (straight, L, Z, U) are tried first; only when those are blocked is a grid searched.
 */

/** How far a line runs straight out of a port before it may turn. */
export const STUB = 24;
/** A line this far inside a widget only touches its edge. */
export const TOUCH = 0.5;
const MARGIN = 18;
export const MIN_STUB = 2;
const ALIGNED = 0.5;
const SAME_POINT = 0.25;
const MAX_GRID_OBSTACLES = 32;
const MAX_KEPT_ROUTES = 2000;
/** Routes by everything they depend on. While something is dragged, most lines stay the same from one frame to the next. */
const keptRoutes = new Map<string, readonly Point[]>();

/** Drops repeated points and points in the middle of a straight line. */
export function simplify(points: readonly Point[]): Point[] {
  const isInLine = (a: Point, b: Point, c: Point) =>
    (["x", "y"] as const).some((axis) => Math.abs(a[axis] - b[axis]) < SAME_POINT && Math.abs(b[axis] - c[axis]) < SAME_POINT);
  const corners: Point[] = [];
  const isRepeated = (p: Point) => corners.length > 0 && distance(p, corners[corners.length - 1]) < SAME_POINT;
  for (const p of points) {
    if (isRepeated(p)) continue;
    if (corners.length > 1 && isInLine(corners[corners.length - 2], corners[corners.length - 1], p)) corners.pop();
    if (!isRepeated(p)) corners.push(p);
  }
  return corners;
}

/** How far `to` is from `from` in this direction. Negative when it is behind. */
export const along = (from: Point, to: Point, direction: Point) => (to.x - from.x) * direction.x + (to.y - from.y) * direction.y;
const step = (p: Point, direction: Point, by: number): Point => ({ x: p.x + direction.x * by, y: p.y + direction.y * by });
const isRectOf = (r: Rect, ...ends: readonly RouteEnd[]) => ends.some((end) => sameRect(r, end.rect));

/** The corner of an L shape: straight out of `from` until level with `target`. */
const cornerTowards = (from: RouteEnd, target: Point): Point => {
  const axis = axisOfDirection(from.out);
  return pointOn(axis, target[axis], from.point[otherAxis(axis)]);
};

export function routeBetween(from: RouteEnd, to: RouteEnd, widgetRects: readonly Rect[]): readonly Point[] {
  const area = relevantArea(from, to, widgetRects);
  const corners = simpleShapes(from, to).find((shape) => {
    const line = [from.edge, ...shape, to.edge];
    return !area.obstacles.some((r) => lineCrossesRect(line, growRect(r, isRectOf(r, from, to) ? -TOUCH : 1.5)));
  });
  if (!corners) return routeOnGrid(from, to, area);
  if (corners.length > 0) return simplify([from.point, ...corners, to.point]);
  // Ports that are a fraction apart still get a level line, not a slanted one.
  const axis = axisOfDirection(from.out);
  return [from.point, pointOn(axis, to.point[axis], from.point[otherAxis(axis)])];
}

/** The corners of each simple shape that can join these ends, best first. */
function simpleShapes(from: RouteEnd, to: RouteEnd): Point[][] {
  const axis = axisOfDirection(from.out),
    cross = otherAxis(axis);
  /** Two corners joined by a line at `position`. */
  const bendAt = (position: number) => [pointOn(axis, position, from.point[cross]), pointOn(axis, position, to.point[cross])];

  if (axis !== axisOfDirection(to.out)) {
    const corner = cornerTowards(from, to.point);
    return along(from.edge, corner, from.out) >= MIN_STUB && along(to.edge, corner, to.out) >= MIN_STUB ? [[corner]] : [];
  }
  const direction = from.out[axis];
  if (direction === to.out[axis]) {
    const furthest = direction > 0 ? Math.max : Math.min;
    return [bendAt(furthest(from.edge[axis], to.edge[axis]) + direction * STUB)];
  }
  const room = along(from.edge, to.edge, from.out);
  const isStraight = Math.abs(from.point[cross] - to.point[cross]) <= ALIGNED && room >= 0;
  return [...(isStraight ? [[]] : []), ...(room >= MIN_STUB ? [bendAt((from.edge[axis] + to.edge[axis]) / 2)] : [])];
}

interface Area {
  readonly obstacles: readonly Rect[];
  readonly bounds: Rect;
}

/** The part of the canvas the route could need: both ends, plus every widget that touches the area found so far. */
function relevantArea(from: RouteEnd, to: RouteEnd, widgetRects: readonly Rect[]): Area {
  const obstacles = [from.rect, to.rect].filter(isNonEmptyRect);
  if (obstacles.length === 2 && sameRect(obstacles[0], obstacles[1])) obstacles.pop();
  const points = [from.edge, to.edge, step(from.edge, from.out, STUB), step(to.edge, to.out, STUB)];
  let bounds = unionRects([...points.map((p) => ({ ...p, width: 0, height: 0 })), ...obstacles])!;
  let others = widgetRects.filter((r) => !isRectOf(r, from, to) && !isStrictlyInside(from.edge, r) && !isStrictlyInside(to.edge, r));
  for (;;) {
    const reach = growRect(bounds, MARGIN + CLEARANCE + 2);
    const near = others.filter((r) => rectsIntersect(r, reach));
    if (near.length === 0) return { obstacles, bounds };
    obstacles.push(...near);
    bounds = unionRects([bounds, ...near])!;
    others = others.filter((r) => !rectsIntersect(r, reach));
  }
}

/** Shortens the straight stretch out of a port when another widget is close in front of it. */
function stubLength(end: RouteEnd, obstacles: readonly Rect[]): number {
  const { edge, out } = end;
  const axis = axisOfDirection(out),
    cross = otherAxis(axis);
  const gaps = obstacles
    .filter((r) => !isRectOf(r, end) && edge[cross] >= r[cross] - 1 && edge[cross] <= r[cross] + r[LENGTH[cross]] + 1)
    .map((r) => (out[axis] > 0 ? r[axis] - edge[axis] : edge[axis] - r[axis] - r[LENGTH[axis]]))
    .filter((room) => room >= -0.5);
  const gap = Math.min(...gaps);
  if (gap >= STUB * 2) return STUB;
  return gap <= 1 ? 0 : gap / 2;
}

function routeOnGrid(from: RouteEnd, to: RouteEnd, area: Area): readonly Point[] {
  const key = JSON.stringify([from, to, area.obstacles]);
  const kept = keptRoutes.get(key);
  if (kept) return kept;
  const route = searchGrid(from, to, area);
  if (keptRoutes.size >= MAX_KEPT_ROUTES) keptRoutes.clear();
  keptRoutes.set(key, route);
  return route;
}

function searchGrid(from: RouteEnd, to: RouteEnd, { obstacles, bounds }: Area): Point[] {
  const first = step(from.edge, from.out, stubLength(from, obstacles));
  const last = step(to.edge, to.out, stubLength(to, obstacles));
  const nearby = nearestObstacles(from, to, obstacles);
  const linesOn = (axis: Axis) => {
    const between = isNonEmptyRect(from.rect) && isNonEmptyRect(to.rect) ? gapBetween(from.rect, to.rect, axis) : null;
    return gridLines(axis, [first[axis], last[axis]], bounds, nearby, between && between.size > 0 ? [between.middle] : []);
  };
  const xs = linesOn("x"),
    ys = linesOn("y");
  const positionOf = (p: Point, { out }: RouteEnd) => ({ column: nearestIndex(xs, p.x), row: nearestIndex(ys, p.y), out });
  const path = findGridPath(xs, ys, positionOf(first, from), positionOf(last, to), obstacles);
  return simplify([from.point, from.edge, first, ...path, last, to.edge, to.point]);
}

/** Limits the size of the grid: the ends' own widgets, then the ones closest to the middle of the route. */
function nearestObstacles(from: RouteEnd, to: RouteEnd, obstacles: readonly Rect[]): readonly Rect[] {
  if (obstacles.length <= MAX_GRID_OBSTACLES) return obstacles;
  const middle = middleOf(from.edge, to.edge);
  const priority = (r: Rect) => (isRectOf(r, from, to) ? -1 : Math.abs(centerOf(r).x - middle.x) + Math.abs(centerOf(r).y - middle.y));
  return obstacles.toSorted((a, b) => priority(a) - priority(b)).slice(0, MAX_GRID_OBSTACLES);
}

/** The space between two rectangles on one axis. Its size is negative when they overlap. */
function gapBetween(a: Rect, b: Rect, axis: Axis) {
  const [first, second] = a[axis] + a[LENGTH[axis]] <= b[axis] ? [a, b] : [b, a];
  const start = first[axis] + first[LENGTH[axis]],
    end = second[axis];
  return { size: end - start, middle: (start + end) / 2 };
}

/** Useful positions for lines on one axis: the ends, around every obstacle, and through narrow gaps between them. */
function gridLines(axis: Axis, ends: readonly [number, number], bounds: Rect, obstacles: readonly Rect[], more: readonly number[]): number[] {
  const around = (r: Rect) => [r[axis] - MARGIN, r[axis] + r[LENGTH[axis]] + MARGIN];
  const lines = [...ends, (ends[0] + ends[1]) / 2, ...around(bounds), ...obstacles.flatMap(around), ...more];
  const narrow = MARGIN * 2;
  for (const [i, a] of obstacles.entries()) {
    for (const b of obstacles.slice(i + 1)) {
      const { size, middle } = gapBetween(a, b, axis);
      if (size >= 0 && size < narrow && gapBetween(a, b, otherAxis(axis)).size <= narrow) lines.push(middle);
    }
  }

  // Lines that almost coincide are merged, preferring the exact positions of the ends.
  const merged: number[] = [];
  for (const line of lines.sort((a, b) => a - b)) {
    if (merged.length === 0 || line - merged[merged.length - 1] > ALIGNED) merged.push(line);
    else if (ends.includes(line)) merged[merged.length - 1] = line;
  }
  return merged;
}

const nearestIndex = (lines: readonly number[], target: number) => lines.indexOf(lowestBy(lines, (line) => Math.abs(line - target))!);

/** Route to a point that is not attached to anything, for a connection that is still being drawn. */
export function routeToPoint(from: RouteEnd, target: Point, widgetRects: readonly Rect[]): readonly Point[] {
  const { edge } = from;
  if (along(edge, target, from.out) >= 0) {
    const corner = cornerTowards(from, target);
    const line = [edge, corner, target];
    const isBlocked = widgetRects.some(
      (r) => !isRectOf(r, from) && !isStrictlyInside(edge, r) && !isStrictlyInside(target, r) && lineCrossesRect(line, growRect(r, 1)),
    );
    if (!isBlocked) return simplify([from.point, corner, target]);
  }
  const axis = axisOf(edge, target);
  const [before, after] = axis === "x" ? (["left", "right"] as const) : (["top", "bottom"] as const);
  return routeBetween(from, freeEnd(target, target[axis] >= edge[axis] ? before : after), widgetRects);
}
