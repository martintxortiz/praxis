import { lowestBy, roundTo } from "../../../lib/values.ts";
import {
  LENGTH,
  axisOf,
  distance,
  distanceToSegment,
  growRect,
  isStrictlyInside,
  lineCrossesRect,
  middleOf,
  otherAxis,
  type Axis,
  type Point,
  type Rect,
} from "../model/geometry.ts";
import { SCREEN } from "../model/style.ts";
import { STUB, TOUCH, simplify } from "../routing/router.ts";
import { mergeGuides, routeStops, type Guide, type Stop } from "./snapping.ts";

/** Reshaping a selected connection by dragging one of its straight segments sideways. */

export interface Segment {
  readonly index: number;
  /** The direction it runs in. It can be dragged along the other axis. */
  readonly axis: Axis;
  /** Where the handle is shown. */
  readonly middle: Point;
}

const MIN_LENGTH = 18;
const HANDLE_MARGIN = 5;
/** Distance kept from widgets when a segment is pushed past them. */
const CLEARANCE = 6;

/** The segments that are long enough on screen to grab. */
export function draggableSegments(route: readonly Point[], scale: number): Segment[] {
  return route.slice(1).flatMap((b, index) => {
    const a = route[index];
    if (distance(a, b) < MIN_LENGTH / scale) return [];
    return [{ index, axis: axisOf(a, b), middle: middleOf(a, b) }];
  });
}

/** The segment under the pointer. Handles win over the line itself; the area around the line's ends is left free. */
export function segmentAt(route: readonly Point[], point: Point, scale: number, strokeWidth: number): Segment | null {
  const segments = draggableSegments(route, scale);
  const reachAlong = (SCREEN.segmentHandleLength / 2 + HANDLE_MARGIN) / scale;
  const reachAcross = (SCREEN.segmentHandleThickness / 2 + HANDLE_MARGIN) / scale;
  const onHandle = segments.filter(({ axis, middle }) => {
    const cross = otherAxis(axis);
    return Math.abs(point[axis] - middle[axis]) <= reachAlong && Math.abs(point[cross] - middle[cross]) <= reachAcross;
  });
  const handle = lowestBy(onHandle, ({ middle }) => distance(point, middle));
  if (handle) return handle;

  const isNearEnd = [route[0], route[route.length - 1]].some((end) => distance(point, end) <= SCREEN.portHit / scale);
  if (isNearEnd) return null;
  const distanceTo = ({ index }: Segment) => distanceToSegment(point, route[index], route[index + 1]);
  return lowestBy(segments, distanceTo, SCREEN.hitTolerance / scale + strokeWidth / 2) ?? null;
}

/** The corners of the route after moving one segment to `position`. Segments at the ends stay attached by a short stub. */
function moveSegment(route: readonly Point[], index: number, axis: Axis, position: number): Point[] {
  const a = route[index],
    b = route[index + 1];
  const isFirst = index === 0,
    isLast = index === route.length - 2;
  const length = distance(a, b);
  const isUnmoved = Math.abs(position - (isLast && !isFirst ? b : a)[axis]) < 0.5;
  if ((isFirst || isLast) && (isUnmoved || length < 4)) return simplify(route).slice(1, -1);

  const moved = (p: Point): Point => ({ ...p, [axis]: position });
  const stubLength = Math.min(STUB, length * (isFirst && isLast ? 1 / 4 : 1 / 3));
  const direction = otherAxis(axis);
  /** Rounded along the line only, because the line would be slanted otherwise. */
  const stub = (from: Point, to: Point): Point => ({
    ...from,
    [direction]: Math.round(from[direction] + Math.sign(to[direction] - from[direction]) * stubLength),
  });
  const before = isFirst ? [a, stub(a, b), moved(stub(a, b))] : [...route.slice(0, index), moved(a)];
  const after = isLast ? [moved(stub(b, a)), stub(b, a), b] : [moved(b), ...route.slice(index + 2)];
  return simplify([...before, ...after]).slice(1, -1);
}

/** What a dragged segment lines up with and has to avoid. */
interface SegmentSurroundings {
  readonly widgetRects: readonly Rect[];
  readonly visibleRects: readonly Rect[];
  readonly otherRoutes: readonly (readonly Point[])[];
}

/** Drags one segment of `route` sideways to `target`. `reach` is how close it must be to line up with something. */
export function dragSegment(
  route: readonly Point[],
  index: number,
  target: number,
  reach: number,
  { widgetRects, visibleRects, otherRoutes }: SegmentSurroundings,
): { waypoints: Point[]; guides: Guide[] } {
  const cross = axisOf(route[index], route[index + 1]);
  const axis = otherAxis(cross);
  const start = route[0],
    end = route[route.length - 1];
  const stops: Stop[] = [
    ...route.flatMap((p, i) => (i === index || i === index + 1 ? [] : [{ position: p[axis], anchors: [p[cross]] }])),
    ...(index === 0 || index === route.length - 2 ? [{ position: route[index][axis], anchors: [route[index][cross], route[index + 1][cross]] }] : []),
    ...visibleRects.flatMap((r) => {
      const from = r[cross],
        to = r[cross] + r[LENGTH[cross]];
      return [
        { position: r[axis], anchors: [from, to] },
        { position: r[axis] + r[LENGTH[axis]] / 2, anchors: [(from + to) / 2] },
        { position: r[axis] + r[LENGTH[axis]], anchors: [from, to] },
      ];
    }),
    ...routeStops(otherRoutes, axis),
  ];

  const closestStop = (among: readonly Stop[], to: number) =>
    reach > 0 ? lowestBy(among, ({ position }) => Math.abs(position - to), reach)?.position : undefined;
  // Where the segment forms one straight line with what comes before or after it. These go first, to not leave a tiny bend.
  const isEnd = index === 0 || index === route.length - 2;
  const straight = [route[index - 1], route[index + 2], ...(isEnd ? [route[index]] : [])]
    .filter((p) => p !== undefined)
    .map((p): Stop => ({ position: p[axis], anchors: [] }));
  const straighten = (position: number) => closestStop(straight, position) ?? position;
  const isLinedUp = (position: number) => reach > 0 && stops.some((stop) => Math.abs(stop.position - position) <= 0.25);

  const position = roundTo(straighten(closestStop(stops, target) ?? Math.round(target)), 2);
  const waypoints = moveSegment(route, index, axis, position);
  if (!crossesWidgets([start, ...waypoints, end], route, widgetRects)) {
    return { waypoints, guides: isLinedUp(position) ? alignmentGuide([start, ...waypoints, end], axis, position, stops) : [] };
  }

  // Blocked: use the closest position that clears the widgets, preferably with some space.
  const edges = (gap: number) => widgetRects.flatMap((r) => [Math.round(r[axis] - gap), Math.round(r[axis] + r[LENGTH[axis]] + gap)]);
  for (const candidates of [[route[index][axis], ...edges(CLEARANCE)], edges(1)]) {
    for (const candidate of candidates.map(straighten).sort((a, b) => Math.abs(a - target) - Math.abs(b - target))) {
      const detour = moveSegment(route, index, axis, candidate);
      if (crossesWidgets([start, ...detour, end], route, widgetRects)) continue;
      return { waypoints: detour, guides: isLinedUp(candidate) ? alignmentGuide([start, ...detour, end], axis, candidate, stops) : [] };
    }
  }
  return { waypoints: route.slice(1, -1), guides: [] };
}

function alignmentGuide(route: readonly Point[], axis: Axis, position: number, stops: readonly Stop[]): Guide[] {
  const cross = otherAxis(axis);
  const isOnLine = (p: Point) => Math.abs(p[axis] - position) <= 0.5;
  const own = route.flatMap((b, i) => (i > 0 && isOnLine(route[i - 1]) && isOnLine(b) ? [route[i - 1][cross], b[cross]] : []));
  const matching = stops.filter((s) => Math.abs(s.position - position) <= 0.6).flatMap((s) => s.anchors);
  return mergeGuides([{ axis, position, anchors: [...own, ...matching] }]).filter((guide) => guide.anchors.length >= 2);
}

/** Whether the new route runs through a widget. Leaving a widget that covers one of the ends is fine. */
function crossesWidgets(route: readonly Point[], original: readonly Point[], widgetRects: readonly Rect[]): boolean {
  const last = route.length - 1,
    originalLast = original.length - 1;
  /** The line still leaves this end in the same direction as before. */
  const isSameExit = (end: Point, next: Point, originalNext: Point) => {
    const axis: Axis = Math.abs(originalNext.y - end.y) <= 0.75 ? "x" : "y";
    const isSideways = Math.abs(next.y - end.y) <= 0.75;
    return isSideways === (axis === "x") && (next[axis] - end[axis]) * (originalNext[axis] - end[axis]) > 0;
  };
  return widgetRects.some((r) => {
    const coversStart = isStrictlyInside(route[0], r),
      coversEnd = isStrictlyInside(route[last], r);
    if ((coversStart && isStrictlyInside(original[1], r)) || (coversEnd && isStrictlyInside(original[originalLast - 1], r))) return false;
    const leavesStart = coversStart && !isStrictlyInside(route[1], r) && isSameExit(route[0], route[1], original[1]);
    const leavesEnd = coversEnd && !isStrictlyInside(route[last - 1], r) && isSameExit(route[last], route[last - 1], original[originalLast - 1]);
    return lineCrossesRect(route.slice(leavesStart ? 1 : 0, leavesEnd ? last : last + 1), growRect(r, -TOUCH));
  });
}
