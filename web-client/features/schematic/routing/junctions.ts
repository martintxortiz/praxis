import { clamp, roundTo } from "../../../lib/values.ts";
import { connectionTest, isTap, type Connection, type ConnectionEnd } from "../model/connection.ts";
import { closestOnLine, distance, lineLength, pointAlongLine, translate, type Point } from "../model/geometry.ts";
import type { Routes } from "../model/ports.ts";

interface Anchor {
  readonly point: Point;
  readonly follows: boolean;
  readonly line: readonly Point[];
}
export type JunctionAnchors = ReadonlyMap<string, { readonly from?: Anchor; readonly to?: Anchor }>;

const END_MARGIN = 6;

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

export function moveAnchors(anchors: JunctionAnchors, by: Point): JunctionAnchors {
  const move = (anchor: Anchor | undefined) => (anchor?.follows ? { ...anchor, point: translate(anchor.point, by) } : anchor);
  return new Map([...anchors].map(([id, { from, to }]) => [id, { from: move(from), to: move(to) }]));
}
