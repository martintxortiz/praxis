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
import { STEP, toStep } from "../model/steps.ts";
import { SCREEN } from "../model/style.ts";
import { STUB, TOUCH, simplify } from "../routing/router.ts";
import { mergeGuides, rectStops, routeStops, type Guide, type Stop } from "./snapping.ts";

export interface Segment {
  readonly index: number;
  readonly axis: Axis;
  readonly middle: Point;
}

const MIN_LENGTH = 18;
const HANDLE_MARGIN = 5;
const CLEARANCE = 6;

export function draggableSegments(route: readonly Point[], scale: number): Segment[] {
  return route.slice(1).flatMap((b, index) => {
    const a = route[index];
    if (distance(a, b) < MIN_LENGTH / scale) return [];
    return [{ index, axis: axisOf(a, b), middle: middleOf(a, b) }];
  });
}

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

function moveSegment(route: readonly Point[], index: number, axis: Axis, position: number, round: (position: number) => number): Point[] {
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
  const stub = (from: Point, to: Point): Point => ({
    ...from,
    [direction]: round(from[direction] + Math.sign(to[direction] - from[direction]) * stubLength),
  });
  const before = isFirst ? [a, stub(a, b), moved(stub(a, b))] : [...route.slice(0, index), moved(a)];
  const after = isLast ? [moved(stub(b, a)), stub(b, a), b] : [moved(b), ...route.slice(index + 2)];
  return simplify([...before, ...after]).slice(1, -1);
}

interface SegmentSurroundings {
  readonly widgetRects: readonly Rect[];
  readonly visibleRects: readonly Rect[];
  readonly otherRoutes: readonly (readonly Point[])[];
}

export function dragSegment(
  route: readonly Point[],
  index: number,
  target: number,
  snapping: number | "steps",
  { widgetRects, visibleRects, otherRoutes }: SegmentSurroundings,
): { waypoints: Point[]; guides: Guide[] } {
  const isOnSteps = snapping === "steps";
  const reach = isOnSteps ? STEP / 2 : snapping;
  const round = isOnSteps ? toStep : Math.round;
  const cross = axisOf(route[index], route[index + 1]);
  const axis = otherAxis(cross);
  const start = route[0],
    end = route[route.length - 1];
  const isEnd = index === 0 || index === route.length - 2;
  const stops: Stop[] = [
    ...route.flatMap((p, i) => (i === index || i === index + 1 ? [] : [{ position: p[axis], anchors: [p[cross]] }])),
    ...(isEnd ? [{ position: route[index][axis], anchors: [route[index][cross], route[index + 1][cross]] }] : []),
    ...visibleRects.flatMap((rect) => rectStops({ rect, flow: { x: 0.5, y: 0.5 } }, axis)),
    ...routeStops(otherRoutes, axis),
  ];

  const closestStop = (among: readonly Stop[], to: number) =>
    reach > 0 ? lowestBy(among, ({ position }) => Math.abs(position - to), reach)?.position : undefined;
  const straight = [route[index - 1], route[index + 2], ...(isEnd ? [route[index]] : [])]
    .filter((p) => p !== undefined)
    .map((p): Stop => ({ position: p[axis], anchors: [] }));
  const straighten = (position: number) => closestStop(straight, position) ?? position;
  const isLinedUp = (position: number) => reach > 0 && stops.some((stop) => Math.abs(stop.position - position) <= 0.25);

  // On the grid, only a line that is nearly straight comes before the grid.
  const position = roundTo(straighten((isOnSteps ? undefined : closestStop(stops, target)) ?? round(target)), 2);
  const waypoints = moveSegment(route, index, axis, position, round);
  if (!crossesWidgets([start, ...waypoints, end], route, widgetRects)) {
    return { waypoints, guides: isLinedUp(position) ? alignmentGuide([start, ...waypoints, end], axis, position, stops) : [] };
  }

  const edges = (gap: number) => widgetRects.flatMap((r) => [Math.round(r[axis] - gap), Math.round(r[axis] + r[LENGTH[axis]] + gap)]);
  for (const candidates of [[route[index][axis], ...edges(CLEARANCE)], edges(1)]) {
    for (const candidate of candidates.map(straighten).sort((a, b) => Math.abs(a - target) - Math.abs(b - target))) {
      const detour = moveSegment(route, index, axis, candidate, round);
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

function crossesWidgets(route: readonly Point[], original: readonly Point[], widgetRects: readonly Rect[]): boolean {
  const last = route.length - 1,
    originalLast = original.length - 1;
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
