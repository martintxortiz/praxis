import {
  axisSegmentIntersectsRectInterior,
  distanceToSegment,
  isNonEmptyRect,
  pointStrictlyInsideRect,
} from "./geometry.ts";
import { collectPolylineAxisTargets } from "./ports.ts";
import { ROUTE_STUB, simplifyOrthogonalPolyline } from "./routing.ts";
import { makeGuide } from "./snap.ts";
import {
  SCHEMATIC_STYLE,
  type AlignmentGuide,
  type ConnectionSegmentHandle,
  type GuideOrientation,
  type Point,
  type Rect,
} from "./types.ts";

const SEG_OBSTACLE_CLEARANCE = 6;

export function getConnectionSegmentHandles(points: readonly Point[], scale: number): ConnectionSegmentHandle[] {
  const handles: ConnectionSegmentHandle[] = [];
  if (points.length < 2) return handles;
  const minWorldLen = 18 / scale;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (Math.hypot(b.x - a.x, b.y - a.y) < minWorldLen) continue;
    const orientation: GuideOrientation = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y) ? "horizontal" : "vertical";
    handles.push({
      index: i,
      orientation,
      midpoint: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      cursor: orientation === "horizontal" ? "ns-resize" : "ew-resize",
    });
  }
  return handles;
}

export function hitTestConnectionSegmentHandle(
  points: readonly Point[],
  world: Point,
  scale: number,
  strokeWidth = 0,
): ConnectionSegmentHandle | null {
  const s = SCHEMATIC_STYLE;
  const handles = getConnectionSegmentHandles(points, scale);
  if (handles.length === 0) return null;

  // First check midpoint pills so an explicit pill always wins near tight corners.
  const halfAlong = (s.segmentHandleLength / 2 + 5) / scale;
  const halfAcross = (s.segmentHandleThickness / 2 + 5) / scale;
  let bestPill: ConnectionSegmentHandle | null = null;
  let bestPillDist2 = Infinity;
  for (const h of handles) {
    const dx = Math.abs(world.x - h.midpoint.x);
    const dy = Math.abs(world.y - h.midpoint.y);
    const hitX = h.orientation === "horizontal" ? halfAlong : halfAcross;
    const hitY = h.orientation === "horizontal" ? halfAcross : halfAlong;
    if (dx <= hitX && dy <= hitY && dx * dx + dy * dy < bestPillDist2) {
      bestPillDist2 = dx * dx + dy * dy;
      bestPill = h;
    }
  }
  if (bestPill) return bestPill;

  // Otherwise allow grabbing anywhere along a draggable segment (outside endpoint reconnect keep-out).
  const segTol = s.connectionHitTolerance / scale + strokeWidth / 2;
  const endKeepOut = s.portHitRadius / scale;
  const fromPt = points[0];
  const toPt = points[points.length - 1];
  if (
    Math.hypot(world.x - fromPt.x, world.y - fromPt.y) <= endKeepOut ||
    Math.hypot(world.x - toPt.x, world.y - toPt.y) <= endKeepOut
  ) {
    return null;
  }

  let bestSeg: ConnectionSegmentHandle | null = null;
  let bestDist = segTol + 1e-9;
  for (const h of handles) {
    const d = distanceToSegment(world, points[h.index], points[h.index + 1]);
    if (d <= segTol && d < bestDist) {
      bestDist = d;
      bestSeg = h;
    }
  }
  return bestSeg;
}

export function computeWaypointsFromSegmentDrag(
  origPoints: readonly Point[],
  segIndex: number,
  cursor: Point,
  { snapThresholdWorld = 0, altKey = false, exactTarget = false }: { snapThresholdWorld?: number; altKey?: boolean; exactTarget?: boolean } = {},
): Point[] {
  const m = origPoints.length - 1;
  if (m < 1 || segIndex < 0 || segIndex >= m) return origPoints.slice(1, -1).map((p) => ({ ...p }));

  const a = origPoints[segIndex];
  const b = origPoints[segIndex + 1];
  const isHoriz = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
  const raw = isHoriz ? cursor.y : cursor.x;

  let target = exactTarget ? Math.round(raw * 100) / 100 : Math.round(raw);
  if (!exactTarget && !altKey && snapThresholdWorld > 0) {
    const cands = [isHoriz ? origPoints[0].y : origPoints[0].x, isHoriz ? origPoints[m].y : origPoints[m].x];
    if (segIndex - 1 >= 0) cands.push(isHoriz ? origPoints[segIndex - 1].y : origPoints[segIndex - 1].x);
    if (segIndex + 2 <= m) cands.push(isHoriz ? origPoints[segIndex + 2].y : origPoints[segIndex + 2].x);
    let best = raw;
    let bestDist = snapThresholdWorld + 1e-9;
    for (const c of cands) {
      if (Math.abs(raw - c) < bestDist) {
        bestDist = Math.abs(raw - c);
        best = c;
      }
    }
    target = Math.round(best);
  }

  if (segIndex > 0 && segIndex < m - 1) {
    const pts = origPoints.map((p) => ({ ...p }));
    if (isHoriz) pts[segIndex].y = pts[segIndex + 1].y = target;
    else pts[segIndex].x = pts[segIndex + 1].x = target;
    return simplifyOrthogonalPolyline(pts).slice(1, -1);
  }

  const segLen = Math.hypot(b.x - a.x, b.y - a.y);
  const origAxis = isHoriz ? (segIndex === 0 ? a.y : b.y) : segIndex === 0 ? a.x : b.x;
  if (Math.abs(target - origAxis) < 0.5 || segLen < 4) {
    return m === 1 ? [] : simplifyOrthogonalPolyline(origPoints).slice(1, -1);
  }

  const stubPt = (from: Point, to: Point, frac: number): Point => {
    const len = Math.min(ROUTE_STUB, segLen * frac);
    return {
      x: Math.round(from.x + ((to.x - from.x) / segLen) * len),
      y: Math.round(from.y + ((to.y - from.y) / segLen) * len),
    };
  };
  const atTarget = (p: Point): Point => (isHoriz ? { x: p.x, y: target } : { x: target, y: p.y });

  if (m === 1) {
    const s0 = stubPt(a, b, 0.25);
    const s1 = stubPt(b, a, 0.25);
    return simplifyOrthogonalPolyline([a, s0, atTarget(s0), atTarget(s1), s1, b]).slice(1, -1);
  }
  if (segIndex === 0) {
    const s0 = stubPt(a, b, 1 / 3);
    return simplifyOrthogonalPolyline([a, s0, atTarget(s0), atTarget(b), ...origPoints.slice(2)]).slice(1, -1);
  }
  const s1 = stubPt(b, a, 1 / 3);
  return simplifyOrthogonalPolyline([...origPoints.slice(0, segIndex), atTarget(a), atTarget(s1), s1, b]).slice(1, -1);
}

function hitsObstacles(fullPts: readonly Point[], origPoints: readonly Point[], obstacles: readonly Rect[]): boolean {
  if (fullPts.length < 2 || obstacles.length === 0) return false;
  const pStart = origPoints[0];
  const pEnd = origPoints[origPoints.length - 1];
  const origNext = origPoints[1];
  const origPrev = origPoints[origPoints.length - 2];

  const isCleanRoundedExit = (endPt: Point, nextPt: Point, origAdj: Point) => {
    const origH = Math.abs(origAdj.y - endPt.y) <= 0.75;
    const curH = Math.abs(nextPt.y - endPt.y) <= 0.75;
    return origH
      ? curH && (nextPt.x - endPt.x) * (origAdj.x - endPt.x) > 0
      : !curH && (nextPt.y - endPt.y) * (origAdj.y - endPt.y) > 0;
  };

  for (const r of obstacles) {
    if (!isNonEmptyRect(r)) continue;
    const startIn = pointStrictlyInsideRect(pStart, r);
    const endIn = pointStrictlyInsideRect(pEnd, r);
    if ((startIn && pointStrictlyInsideRect(origNext, r)) || (endIn && pointStrictlyInsideRect(origPrev, r))) continue;
    for (let i = 0; i < fullPts.length - 1; i++) {
      if (i === 0 && startIn && !pointStrictlyInsideRect(fullPts[1], r) && isCleanRoundedExit(pStart, fullPts[1], origNext)) continue;
      if (i === fullPts.length - 2 && endIn && !pointStrictlyInsideRect(fullPts[i], r) && isCleanRoundedExit(pEnd, fullPts[i], origPrev)) continue;
      if (axisSegmentIntersectsRectInterior(fullPts[i], fullPts[i + 1], r, 0.5)) return true;
    }
  }
  return false;
}

export function stepSegmentDrag(
  origPoints: readonly Point[],
  segIndex: number,
  cursor: Point,
  {
    snapThresholdWorld = 0,
    altKey = false,
    extraRects = [],
    otherRoutes = [],
    obstacleRects = [],
  }: {
    snapThresholdWorld?: number;
    altKey?: boolean;
    extraRects?: readonly Rect[];
    otherRoutes?: readonly (readonly Point[])[];
    obstacleRects?: readonly Rect[];
  } = {},
): { waypoints: Point[]; guides: AlignmentGuide[] } {
  const m = origPoints.length - 1;
  if (m < 1 || segIndex < 0 || segIndex >= m) {
    return { waypoints: origPoints.slice(1, -1).map((p) => ({ ...p })), guides: [] };
  }

  const a = origPoints[segIndex];
  const b = origPoints[segIndex + 1];
  const isHoriz = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);

  const targets: { value: number; anchors: number[] }[] = [];
  for (let i = 0; i <= m; i++) {
    if (i !== segIndex && i !== segIndex + 1) {
      targets.push({ value: isHoriz ? origPoints[i].y : origPoints[i].x, anchors: [isHoriz ? origPoints[i].x : origPoints[i].y] });
    }
  }
  // Allow outer or straight segments to snap cleanly back onto their original port axis.
  if (segIndex === 0 || segIndex === m - 1) {
    const origAxis = isHoriz ? (segIndex === 0 ? a.y : b.y) : segIndex === 0 ? a.x : b.x;
    targets.push({ value: origAxis, anchors: [isHoriz ? a.x : a.y, isHoriz ? b.x : b.y] });
  }
  for (const r of extraRects) {
    const [p, s, a0, a1] = isHoriz ? [r.y, r.height, r.x, r.x + r.width] : [r.x, r.width, r.y, r.y + r.height];
    targets.push({ value: p, anchors: [a0, a1] }, { value: p + s / 2, anchors: [(a0 + a1) / 2] }, { value: p + s, anchors: [a0, a1] });
  }
  if (otherRoutes.length > 0) targets.push(...collectPolylineAxisTargets(otherRoutes, isHoriz));

  const raw = isHoriz ? cursor.y : cursor.x;
  let snappedValue = Math.round(raw);
  let matched = false;
  if (!altKey && snapThresholdWorld > 0) {
    let bestDist = snapThresholdWorld + 1e-9;
    for (const t of targets) {
      if (Math.abs(raw - t.value) < bestDist) {
        bestDist = Math.abs(raw - t.value);
        snappedValue = Math.round(t.value * 100) / 100;
        matched = true;
      }
    }
  }

  const buildAt = (val: number, exactTarget: boolean) =>
    computeWaypointsFromSegmentDrag(origPoints, segIndex, isHoriz ? { x: cursor.x, y: val } : { x: val, y: cursor.y }, {
      altKey: true,
      exactTarget,
    });

  let waypoints = buildAt(snappedValue, matched);

  if (obstacleRects.length > 0 && hitsObstacles([origPoints[0], ...waypoints, origPoints[m]], origPoints, obstacleRects)) {
    const origAxis = isHoriz ? a.y : a.x;
    const preferred = new Set<number>([origAxis]);
    const tight = new Set<number>();
    for (const r of obstacleRects) {
      if (!isNonEmptyRect(r)) continue;
      const rMin = isHoriz ? r.y : r.x;
      const rMax = isHoriz ? r.y + r.height : r.x + r.width;
      preferred.add(Math.round(rMin - SEG_OBSTACLE_CLEARANCE));
      preferred.add(Math.round(rMax + SEG_OBSTACLE_CLEARANCE));
      tight.add(Math.round(rMin - 1));
      tight.add(Math.round(rMax + 1));
    }
    const pick = (cands: ReadonlySet<number>) => {
      let best: { val: number; waypoints: Point[]; dist: number } | null = null;
      for (const cand of cands) {
        const dist = Math.abs(cand - raw);
        if (best && dist >= best.dist) continue;
        const wp = buildAt(cand, true);
        if (!hitsObstacles([origPoints[0], ...wp, origPoints[m]], origPoints, obstacleRects)) {
          best = { val: cand, waypoints: wp, dist };
        }
      }
      return best;
    };
    const picked = pick(preferred) ?? pick(tight);
    if (picked) {
      if (Math.abs(picked.val - snappedValue) > 0.25) matched = false;
      snappedValue = picked.val;
      waypoints = picked.waypoints;
    } else {
      matched = false;
      snappedValue = origAxis;
      waypoints = origPoints.slice(1, -1).map((p) => ({ ...p }));
    }
  }

  if (!matched) return { waypoints, guides: [] };

  const fullPts = [origPoints[0], ...waypoints, origPoints[m]];
  const segAnchors: number[] = [];
  for (let i = 0; i < fullPts.length - 1; i++) {
    const pA = fullPts[i];
    const pB = fullPts[i + 1];
    if (isHoriz ? Math.abs(pA.y - snappedValue) <= 0.5 && Math.abs(pB.y - snappedValue) <= 0.5 : Math.abs(pA.x - snappedValue) <= 0.5 && Math.abs(pB.x - snappedValue) <= 0.5) {
      segAnchors.push(isHoriz ? pA.x : pA.y, isHoriz ? pB.x : pB.y);
    }
  }
  const anchors = segAnchors.length > 0 ? segAnchors : [isHoriz ? a.x : a.y, isHoriz ? b.x : b.y];
  for (const t of targets) if (Math.abs(t.value - snappedValue) <= 0.6) anchors.push(...t.anchors);
  const guide = makeGuide(isHoriz ? "horizontal" : "vertical", "center", snappedValue, anchors);
  return { waypoints, guides: guide && guide.anchors.length >= 2 ? [guide] : [] };
}
