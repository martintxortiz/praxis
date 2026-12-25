import { clamp, roundTo } from "../../../lib/values.ts";
import { connectionTest, isTap, type Connection, type ConnectionEnd } from "../model/connection.ts";
import { closestOnLine, distance, lineLength, pointAlongLine, translate, type Point } from "../model/geometry.ts";
import type { Routes } from "../model/ports.ts";

/**
 * A junction is saved as a fraction of its line's length, so it would slide along when that line changes shape.
 * Anchors remember where junctions were before a change, so that they can be put back on the nearest spot.
 */
interface Anchor {
  readonly point: Point;
  /** True when the connection's other end is being moved, so the junction follows it. */
  readonly follows: boolean;
  /** The line's route before the change. While it stays the same there is nothing to correct. */
  readonly line: readonly Point[];
}
export type JunctionAnchors = ReadonlyMap<string, { readonly from?: Anchor; readonly to?: Anchor }>;

/** Junctions stay this far from the ends of their line. */
const END_MARGIN = 6;

/** The position (0..1) on the line closest to `point`. */
export function closestT(line: readonly Point[], point: Point, margin = END_MARGIN): number {
  const closest = closestOnLine(line, point);
  const length = lineLength(line);
  if (!closest || length <= 1e-6) return 0.5;
  const inset = Math.min(length * 0.08, margin);
  return clamp(roundTo(clamp(closest.arc, inset, length - inset) / length, 6), 0.001, 0.999);
}

export const anchoredT = (t: number, anchor: Anchor | undefined, line: readonly Point[]): number =>
  !anchor || line.length < 2 || isSameLine(line, anchor.line) ? t : closestT(line, anchor.point);

const isSameLine = (a: readonly Point[], b: readonly Point[]) => a.length === b.length && a.every((p, i) => distance(p, b[i]) <= 0.25);

/** Remembers where every junction is. Connections that move as a whole with `movingWidgetIds` need no correction. */
export function anchorJunctions(connections: readonly Connection[], routes: Routes, movingWidgetIds: ReadonlySet<string>): JunctionAnchors {
  const isMoving = connectionTest(connections, (id) => movingWidgetIds.has(id), "every");
  const anchorAt = (end: ConnectionEnd, otherEnd: ConnectionEnd): Anchor | undefined => {
    const line = isTap(end) ? routes.get(end.connectionId) : undefined;
    const place = isTap(end) && line && pointAlongLine(line, end.t);
    return line && place ? { point: place.point, follows: isMoving(otherEnd), line } : undefined;
  };
  return new Map(
    connections
      .filter(({ from, to }) => (isTap(from) || isTap(to)) && !(isMoving(from) && isMoving(to)))
      .map(({ id, from, to }) => [id, { from: anchorAt(from, to), to: anchorAt(to, from) }]),
  );
}

/** Moves the anchors whose connection follows the dragged widgets. */
export function moveAnchors(anchors: JunctionAnchors, by: Point): JunctionAnchors {
  const move = (anchor: Anchor | undefined) => (anchor?.follows ? { ...anchor, point: translate(anchor.point, by) } : anchor);
  return new Map([...anchors].map(([id, { from, to }]) => [id, { from: move(from), to: move(to) }]));
}
