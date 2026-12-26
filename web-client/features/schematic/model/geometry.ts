import { clamp } from "../../../lib/values.ts";

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface Rect extends Point, Size {}

/** Also names directions: a horizontal line runs along "x". */
export type Axis = "x" | "y";
export const AXES: readonly Axis[] = ["x", "y"];
export const LENGTH = { x: "width", y: "height" } as const;
export const otherAxis = (axis: Axis): Axis => (axis === "x" ? "y" : "x");

export type Side = "top" | "right" | "bottom" | "left";
export const SIDES: readonly Side[] = ["top", "right", "bottom", "left"];
/** The direction pointing away from a widget on each side. */
export const OUTWARD: Record<Side, Point> = { top: { x: 0, y: -1 }, right: { x: 1, y: 0 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 } };
export const axisOfDirection = (direction: Point): Axis => (direction.x !== 0 ? "x" : "y");

export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
export const translate = (p: Point, by: Point): Point => ({ x: p.x + by.x, y: p.y + by.y });
export const middleOf = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
export const axisOf = (a: Point, b: Point): Axis => (Math.abs(b.x - a.x) >= Math.abs(b.y - a.y) ? "x" : "y");
/** The point at `position` on `axis`, and at `cross` on the other axis. */
export const pointOn = (axis: Axis, position: number, cross: number): Point => (axis === "x" ? { x: position, y: cross } : { x: cross, y: position });

// Rectangles

export const centerOf = (r: Rect): Point => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
export const isNonEmptyRect = (r: Rect) => r.width > 0.5 && r.height > 0.5;
export const growRect = (r: Rect, by: number): Rect => ({ x: r.x - by, y: r.y - by, width: r.width + by * 2, height: r.height + by * 2 });

export const pointInRect = (p: Point, r: Rect) => p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height;
/** Clear of the edge. */
export const isStrictlyInside = (p: Point, r: Rect) => pointInRect(p, growRect(r, -0.75));
export const rectsIntersect = (a: Rect, b: Rect) => a.x <= b.x + b.width && a.x + a.width >= b.x && a.y <= b.y + b.height && a.y + a.height >= b.y;
export const sameRect = (a: Rect, b: Rect) =>
  Math.abs(a.x - b.x) < 0.25 && Math.abs(a.y - b.y) < 0.25 && Math.abs(a.width - b.width) < 0.25 && Math.abs(a.height - b.height) < 0.25;

/** Smallest rectangle containing every point. */
export function boundsOf(points: readonly Point[]): Rect | null {
  if (points.length === 0) return null;
  let { x, y } = points[0],
    right = x,
    bottom = y;
  for (const p of points) {
    x = Math.min(x, p.x);
    y = Math.min(y, p.y);
    right = Math.max(right, p.x);
    bottom = Math.max(bottom, p.y);
  }
  return { x, y, width: right - x, height: bottom - y };
}

export const unionRects = (rects: readonly Rect[]) => boundsOf(rects.flatMap((r) => [r, { x: r.x + r.width, y: r.y + r.height }]));

// Lines through several points

function closestOnSegment(p: Point, a: Point, b: Point) {
  const dx = b.x - a.x,
    dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  const fraction = lengthSquared <= 1e-9 ? 0 : clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSquared, 0, 1);
  const point = { x: a.x + dx * fraction, y: a.y + dy * fraction };
  return { point, distance: distance(p, point) };
}

export const distanceToSegment = (p: Point, a: Point, b: Point) => closestOnSegment(p, a, b).distance;

/** Whether a segment passes through the rectangle (Liang–Barsky clipping). Only touching its edge does not count. */
export function segmentCrossesRect(a: Point, b: Point, r: Rect): boolean {
  let enter = 0,
    exit = 1;
  for (const axis of AXES) {
    const step = b[axis] - a[axis];
    const toStart = r[axis] - a[axis],
      toEnd = toStart + r[LENGTH[axis]];
    if (Math.abs(step) < 1e-9) {
      if (toStart >= 0 || toEnd <= 0) return false;
      continue;
    }
    enter = Math.max(enter, Math.min(toStart / step, toEnd / step));
    exit = Math.min(exit, Math.max(toStart / step, toEnd / step));
  }
  return enter < exit;
}

/** Calls `test` with each segment of the line until one matches. */
export const someSegment = (line: readonly Point[], test: (a: Point, b: Point) => boolean) => line.some((b, i) => i > 0 && test(line[i - 1], b));
export const lineCrossesRect = (line: readonly Point[], r: Rect) => someSegment(line, (a, b) => segmentCrossesRect(a, b, r));

export const lineLength = (line: readonly Point[]) => line.reduce((total, p, i) => (i > 0 ? total + distance(line[i - 1], p) : 0), 0);

/** The point at fraction `t` (0..1) of the line's length, and the direction of the line there. */
export function pointAlongLine(line: readonly Point[], t: number): { point: Point; axis: Axis } | null {
  if (line.length < 2) return null;
  let remaining = clamp(t, 0, 1) * lineLength(line);
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1],
      b = line[i];
    const length = distance(a, b);
    if (length > 1e-6 && (length >= remaining || i === line.length - 1)) {
      const fraction = clamp(remaining / length, 0, 1);
      return { point: { x: a.x + (b.x - a.x) * fraction, y: a.y + (b.y - a.y) * fraction }, axis: axisOf(a, b) };
    }
    remaining -= length;
  }
  return { point: line[line.length - 1], axis: "x" };
}

/** Closest place on the line: the point, its distance, its segment, and how far along the line it is. */
export function closestOnLine(line: readonly Point[], target: Point) {
  let best: { point: Point; distance: number; a: Point; b: Point; arc: number } | null = null;
  let travelled = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1],
      b = line[i];
    const closest = closestOnSegment(target, a, b);
    if (!best || closest.distance < best.distance) best = { ...closest, a, b, arc: travelled + distance(a, closest.point) };
    travelled += distance(a, b);
  }
  return best;
}
