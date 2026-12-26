import { clamp, lowestBy } from "../../../lib/values.ts";
import { AXES, LENGTH, otherAxis, translate, type Axis, type Point, type Rect, type Size } from "../model/geometry.ts";
import { LIMITS } from "../model/style.ts";

/** Lines things up with each other while they are dragged or resized. Each axis is handled on its own. */

/** A line showing that things share a position on `axis`. The anchors are the points it connects, in order. */
export interface Guide {
  readonly axis: Axis;
  readonly position: number;
  readonly anchors: readonly number[];
}

/** A position worth lining up with, and where along the other axis it comes from. */
export interface Stop {
  readonly position: number;
  readonly anchors: readonly number[];
}

/** A rectangle to line up with. `flow` is the fraction of its size where pipes run through, usually the middle. */
export interface SnapRect {
  readonly rect: Rect;
  readonly flow: Point;
}

/** Joins guides that lie on the same line and drops anchors that nearly coincide. */
export function mergeGuides(guides: readonly Guide[]): Guide[] {
  const merged = new Map<string, { axis: Axis; position: number; anchors: number[] }>();
  for (const { axis, position, anchors } of guides) {
    const key = `${axis}:${Math.round(position * 100)}`;
    const known = merged.get(key);
    if (known) known.anchors.push(...anchors);
    else merged.set(key, { axis, position, anchors: [...anchors] });
  }
  return Array.from(merged.values(), (guide) => {
    const anchors: number[] = [];
    for (const a of guide.anchors.sort((a, b) => a - b)) if (anchors.length === 0 || a - anchors[anchors.length - 1] > 0.1) anchors.push(a);
    return { ...guide, anchors };
  });
}

/** Distance to the closest stop, if there is one within reach. */
function snapOffset(positions: readonly number[], stops: readonly Stop[], reach: number): number | undefined {
  const offsets = positions.flatMap((position) => stops.map((stop) => stop.position - position));
  return lowestBy(offsets, Math.abs, reach);
}

/** The start, flow line and end of a rectangle. */
function rectStops({ rect, flow }: SnapRect, axis: Axis): [Stop, Stop, Stop] {
  const cross = otherAxis(axis);
  const start = rect[axis],
    length = rect[LENGTH[axis]];
  const crossStart = rect[cross],
    crossLength = rect[LENGTH[cross]];
  const edge = [crossStart, crossStart + crossLength];
  return [
    { position: start, anchors: edge },
    { position: start + length * flow[axis], anchors: [crossStart + crossLength / 2] },
    { position: start + length, anchors: edge },
  ];
}

const matchingGuides = (axis: Axis, moving: readonly Stop[], targets: readonly Stop[]): Guide[] =>
  moving.flatMap((m) =>
    targets
      .filter((t) => Math.abs(m.position - t.position) <= 0.05)
      .map((t) => ({ axis, position: t.position, anchors: [...m.anchors, ...t.anchors] })),
  );

/** A connection that runs straight once its moving `end` is level with `stop` on `axis`. */
export interface Pipe {
  readonly axis: Axis;
  readonly end: Point;
  readonly stop: Stop;
}

/**
 * Corrects a dragged rectangle so it lines up with others: edges with edges, and flow lines with flow lines and `points`.
 * Straight pipes go first, because a pipe with a tiny bend is never what someone wants.
 */
export function snapMove(
  moving: SnapRect,
  others: readonly SnapRect[],
  points: readonly Point[],
  reach: Readonly<Record<Axis, number>>,
  { lockedAxis, pipes = [] }: { readonly lockedAxis?: Axis; readonly pipes?: readonly Pipe[] } = {},
): { offset: Point; guides: Guide[] } {
  const offset = { x: 0, y: 0 };
  const targets = AXES.filter((axis) => axis !== lockedAxis).map((axis) => {
    const stops = others.map((other) => rectStops(other, axis));
    return {
      axis,
      edges: stops.flatMap(([start, , end]) => [start, end]),
      flows: [...stops.map(([, flow]) => flow), ...points.map((p) => ({ position: p[axis], anchors: [p[otherAxis(axis)]] }))],
      pipes: pipes.filter((pipe) => pipe.axis === axis),
    };
  });
  for (const { axis, edges, flows, pipes: bent } of targets) {
    const [start, flow, end] = rectStops(moving, axis);
    const toStraight = lowestBy(
      bent.map((pipe) => pipe.stop.position - pipe.end[axis]),
      Math.abs,
      reach[axis],
    );
    const toOthers = [snapOffset([start.position, end.position], edges, reach[axis]), snapOffset([flow.position], flows, reach[axis])];
    offset[axis] =
      toStraight ??
      lowestBy(
        toOthers.filter((found) => found !== undefined),
        Math.abs,
      ) ??
      0;
  }

  const snapped = { ...moving, rect: { ...moving.rect, ...translate(moving.rect, offset) } };
  const guides = targets.flatMap(({ axis, edges, flows, pipes: bent }) => {
    const [start, flow, end] = rectStops(snapped, axis);
    const straight = bent.flatMap((pipe) => {
      const point = translate(pipe.end, offset);
      return matchingGuides(axis, [{ position: point[axis], anchors: [point[otherAxis(axis)]] }], [pipe.stop]);
    });
    return [...matchingGuides(axis, [start, end], edges), ...matchingGuides(axis, [flow], flows), ...straight];
  });
  return { offset, guides: mergeGuides(guides) };
}

/** Which edge is dragged on each axis: -1 for left or top, 1 for right or bottom, 0 for neither. */
export interface ResizeHandle {
  readonly x: -1 | 0 | 1;
  readonly y: -1 | 0 | 1;
}

interface ResizeOptions {
  readonly min: Size;
  /** Resize both sides at once, keeping the centre in place. */
  readonly fromCenter: boolean;
  readonly keepAspect: boolean;
  /** Rectangles to line up with, and from how far away. */
  readonly others: readonly SnapRect[];
  readonly reach: number;
}

const MAX_SIZE = LIMITS.widgetSize[1];

/** Resizes `origin` after its handle was dragged by `by`. */
export function resizeRect(origin: Rect, handle: ResizeHandle, by: Point, options: ResizeOptions): { rect: Rect; guides: Guide[] } {
  const { min, fromCenter, keepAspect, others, reach } = options;
  const growth = fromCenter ? 2 : 1;
  const isAllowed = (length: number, axis: Axis) => length >= min[LENGTH[axis]] - 1e-6 && length <= MAX_SIZE + 1e-6;
  const limit = (length: number, axis: Axis) => clamp(Math.round(length), min[LENGTH[axis]], MAX_SIZE);
  /** Position of the new rectangle: the middle, or the edge opposite the handle, stays where it was. */
  const place = ({ width, height }: Size): Rect => {
    const start = (axis: Axis, length: number) => {
      const before = origin[LENGTH[axis]];
      if (fromCenter || handle[axis] === 0) return origin[axis] + (before - length) / 2;
      return handle[axis] < 0 ? origin[axis] + before - length : origin[axis];
    };
    return { x: start("x", width), y: start("y", height), width, height };
  };
  const scaleTo = (scale: number): Size => ({ width: origin.width * scale, height: origin.height * scale });

  let size: Size = origin;
  if (keepAspect) {
    const scales = AXES.filter((axis) => handle[axis] !== 0).map(
      (axis) => (origin[LENGTH[axis]] + growth * handle[axis] * by[axis]) / origin[LENGTH[axis]],
    );
    const largest = Math.min(MAX_SIZE / origin.width, MAX_SIZE / origin.height);
    const smallest = Math.min(largest, Math.max(min.width / origin.width, min.height / origin.height));
    const { width, height } = scaleTo(clamp(Math.max(...scales), smallest, largest));
    size = { width: limit(width, "x"), height: limit(height, "y") };
  } else {
    const resized = (axis: Axis) => {
      const length = origin[LENGTH[axis]];
      return handle[axis] === 0 ? length : limit(length + growth * Math.round(handle[axis] * by[axis]), axis);
    };
    size = { width: resized("x"), height: resized("y") };
  }

  const draggedEdge = (rect: Rect, axis: Axis) => (handle[axis] < 0 ? rect[axis] : rect[axis] + rect[LENGTH[axis]]);
  const targets = { x: others.flatMap((o) => rectStops(o, "x")), y: others.flatMap((o) => rectStops(o, "y")) };
  let closest = Infinity;
  const unsnapped = place(size),
    unsnappedSize = size;
  for (const axis of AXES) {
    if (handle[axis] === 0) continue;
    const offset = snapOffset([draggedEdge(unsnapped, axis)], targets[axis], reach) ?? 0;
    const length = unsnappedSize[LENGTH[axis]] + growth * handle[axis] * offset;
    if (offset === 0) continue;
    if (!keepAspect) {
      if (isAllowed(length, axis)) size = { ...size, [LENGTH[axis]]: length };
      continue;
    }
    // Only one axis can decide the scale: the one that is closest to lining up.
    const scaled = scaleTo(length / origin[LENGTH[axis]]);
    if (Math.abs(offset) >= closest || !isAllowed(scaled.width, "x") || !isAllowed(scaled.height, "y")) continue;
    closest = Math.abs(offset);
    size = scaled;
  }

  const snapped = place(size);
  const guides = AXES.filter((axis) => handle[axis] !== 0).flatMap((axis) => {
    const cross = otherAxis(axis);
    const edge = { position: draggedEdge(snapped, axis), anchors: [snapped[cross], snapped[cross] + snapped[LENGTH[cross]]] };
    return mergeGuides(matchingGuides(axis, [edge], targets[axis]));
  });
  const { x, y, width, height } = place({ width: Math.round(size.width), height: Math.round(size.height) });
  return { rect: { x: Math.round(x), y: Math.round(y), width, height }, guides };
}

/** Lines and ends of routes, as positions on `axis` to line up with. */
export function routeStops(routes: readonly (readonly Point[])[], axis: Axis): Stop[] {
  const cross = otherAxis(axis);
  const stops: Stop[] = [];
  for (const route of routes) {
    for (let i = 1; i < route.length; i++) {
      const a = route[i - 1],
        b = route[i];
      if (Math.abs(a[axis] - b[axis]) <= 0.5 && Math.abs(a[cross] - b[cross]) > 0.5) {
        stops.push({ position: (a[axis] + b[axis]) / 2, anchors: [a[cross], b[cross]] });
      }
    }
    for (const end of [route[0], route[route.length - 1]]) stops.push({ position: end[axis], anchors: [end[cross]] });
  }
  return stops;
}
