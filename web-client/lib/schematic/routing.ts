import {
  axisSegmentIntersectsRectInterior,
  dedupeSorted,
  isNonEmptyRect,
  pointStrictlyInsideRect,
  polylineHitsRects,
  projectPointToPolylineT,
  sameRectApprox,
  samplePolylineAtT,
} from "./geometry.ts";
import {
  DEFAULT_PORT_T,
  createTapGraphEvaluator,
  getEndpointT,
  getSideNormal,
  getWidgetPortPoint,
  inferTapSide,
  isTapEndpoint,
} from "./ports.ts";
import type { ConnectionSide, GuideOrientation, Point, Rect, SchematicConnection } from "./types.ts";

export const ROUTE_STUB = 24;
const MIN_STUB = 2;
const BOX_PAD = 18;
const BEND_PENALTY = 120;
const TIGHT_GAP_PENALTY = 240;
const CLEARANCE = 3;
const OBSTACLE_PENALTY = 1e9;
const MAX_GRID_OBSTACLES = 32;
const EPS = 0.5;

export function simplifyOrthogonalPolyline(raw: readonly Point[]): Point[] {
  const pts: Point[] = [];
  for (const p of raw) {
    const prev = pts[pts.length - 1];
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) >= 0.25) pts.push(p);
  }
  if (pts.length <= 2) return pts;
  const out: Point[] = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = out[out.length - 1], b = pts[i], c = pts[i + 1];
    if (!((Math.abs(a.x - b.x) < 0.25 && Math.abs(b.x - c.x) < 0.25) || (Math.abs(a.y - b.y) < 0.25 && Math.abs(b.y - c.y) < 0.25))) {
      out.push(b);
    }
  }
  const last = pts[pts.length - 1];
  if (Math.hypot(last.x - out[out.length - 1].x, last.y - out[out.length - 1].y) >= 0.25) out.push(last);
  return out;
}

function fastPathBlocked(pts: readonly Point[], fromRect: Rect, toRect: Rect, obstacles: readonly Rect[]) {
  for (let i = 0; i < pts.length - 1; i++) {
    for (const r of obstacles) {
      const shrink = sameRectApprox(r, fromRect) || sameRectApprox(r, toRect) ? 0.5 : -1.5;
      if (axisSegmentIntersectsRectInterior(pts[i], pts[i + 1], r, shrink)) return true;
    }
  }
  return false;
}

function collectObstacles(fromRect: Rect, toRect: Rect, b1: Point, b2: Point, n1: Point, n2: Point, all?: readonly Rect[]) {
  const included: Rect[] = [];
  if (isNonEmptyRect(fromRect)) included.push(fromRect);
  if (isNonEmptyRect(toRect) && (!isNonEmptyRect(fromRect) || !sameRectApprox(fromRect, toRect))) included.push(toRect);

  let minX = Math.min(b1.x, b2.x, b1.x + n1.x * ROUTE_STUB, b2.x + n2.x * ROUTE_STUB);
  let maxX = Math.max(b1.x, b2.x, b1.x + n1.x * ROUTE_STUB, b2.x + n2.x * ROUTE_STUB);
  let minY = Math.min(b1.y, b2.y, b1.y + n1.y * ROUTE_STUB, b2.y + n2.y * ROUTE_STUB);
  let maxY = Math.max(b1.y, b2.y, b1.y + n1.y * ROUTE_STUB, b2.y + n2.y * ROUTE_STUB);
  const grow = (r: Rect) => {
    minX = Math.min(minX, r.x); minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.width); maxY = Math.max(maxY, r.y + r.height);
  };
  included.forEach(grow);
  if (!all?.length) return { obstacles: included, minX, minY, maxX, maxY };

  const rest = all.filter(
    (r) =>
      isNonEmptyRect(r) &&
      !(isNonEmptyRect(fromRect) && sameRectApprox(r, fromRect)) &&
      !(isNonEmptyRect(toRect) && sameRectApprox(r, toRect)) &&
      !pointStrictlyInsideRect(b1, r) &&
      !pointStrictlyInsideRect(b2, r),
  );
  const pad = BOX_PAD + CLEARANCE + 2;
  for (let changed = true; changed && rest.length > 0; ) {
    changed = false;
    let w = 0;
    for (const r of rest) {
      if (r.x <= maxX + pad && r.x + r.width >= minX - pad && r.y <= maxY + pad && r.y + r.height >= minY - pad) {
        included.push(r);
        grow(r);
        changed = true;
      } else rest[w++] = r;
    }
    rest.length = w;
  }
  return { obstacles: included, minX, minY, maxX, maxY };
}

function adaptiveStub(p: Point, n: Point, obstacles: readonly Rect[], own: Rect): number {
  const hasOwn = isNonEmptyRect(own);
  let minGap = Infinity;
  for (const r of obstacles) {
    if (!isNonEmptyRect(r) || (hasOwn && sameRectApprox(r, own))) continue;
    const gap =
      n.x !== 0 && p.y >= r.y - 1 && p.y <= r.y + r.height + 1
        ? n.x > 0 ? r.x - p.x : p.x - (r.x + r.width)
        : n.y !== 0 && p.x >= r.x - 1 && p.x <= r.x + r.width + 1
          ? n.y > 0 ? r.y - p.y : p.y - (r.y + r.height)
          : Infinity;
    if (gap >= -0.5 && gap < minGap) minGap = Math.max(0, gap);
  }
  return minGap < ROUTE_STUB * 2 ? (minGap <= 1 ? 0 : Math.min(ROUTE_STUB, minGap / 2)) : ROUTE_STUB;
}

function runAStar(
  xs: readonly number[],
  ys: readonly number[],
  sIx: number,
  sIy: number,
  eIx: number,
  eIy: number,
  n1: Point,
  n2: Point,
  obstacles: readonly Rect[],
): Point[] {
  const cols = xs.length, rows = ys.length;
  const obsAtX = xs.map((x) => obstacles.filter((r) => x > r.x - CLEARANCE && x < r.x + r.width + CLEARANCE));
  const obsAtY = ys.map((y) => obstacles.filter((r) => y > r.y - CLEARANCE && y < r.y + r.height + CLEARANCE));

  const idx = (ix: number, iy: number, dir: number) => (iy * cols + ix) * 2 + dir;
  const total = cols * rows * 2;
  const dist = new Float64Array(total).fill(Infinity);
  const prev = new Int32Array(total).fill(-1);
  const visited = new Uint8Array(total);
  const start = idx(sIx, sIy, n1.x !== 0 ? 0 : 1);
  const endDir = n2.x !== 0 ? 0 : 1;
  const endSame = idx(eIx, eIy, endDir);
  const endOther = idx(eIx, eIy, 1 - endDir);
  const gx = xs[eIx], gy = ys[eIy];
  dist[start] = 0;

  // Compact binary min-heap on f = g + h.
  const hs: number[] = [], hf: number[] = [];
  const push = (s: number, f: number) => {
    let i = hs.length;
    hs.push(s); hf.push(f);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (hf[p] <= f) break;
      hs[i] = hs[p]; hf[i] = hf[p]; i = p;
    }
    hs[i] = s; hf[i] = f;
  };
  const pop = () => {
    const top = hs[0], ls = hs.pop()!, lf = hf.pop()!, n = hs.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let c = (i << 1) + 1;
        if (c >= n) break;
        if (c + 1 < n && hf[c + 1] < hf[c]) c++;
        if (lf <= hf[c]) break;
        hs[i] = hs[c]; hf[i] = hf[c]; i = c;
      }
      hs[i] = ls; hf[i] = lf;
    }
    return top;
  };

  push(start, Math.abs(xs[sIx] - gx) + Math.abs(ys[sIy] - gy));
  const dirs: readonly [number, number, number][] = [[1, 0, 0], [-1, 0, 0], [0, 1, 1], [0, -1, 1]];
  let bestGoal = Infinity;

  while (hs.length > 0 && hf[0] < bestGoal) {
    const s = pop();
    if (visited[s]) continue;
    visited[s] = 1;
    const g = dist[s];
    if (s === endSame) { bestGoal = Math.min(bestGoal, g); continue; }
    if (s === endOther) { bestGoal = Math.min(bestGoal, g + BEND_PENALTY); continue; }

    const dir = s & 1, cell = s >> 1, iy = Math.floor(cell / cols), ix = cell - iy * cols;
    const curPt: Point = { x: xs[ix], y: ys[iy] };

    for (const [dx, dy, nDir] of dirs) {
      const nix = ix + dx, niy = iy + dy;
      if (nix < 0 || nix >= cols || niy < 0 || niy >= rows) continue;
      const ns = idx(nix, niy, nDir);
      if (visited[ns]) continue;

      const nxtPt: Point = { x: xs[nix], y: ys[niy] };
      let cost = Math.abs(nxtPt.x - curPt.x) + Math.abs(nxtPt.y - curPt.y) + (nDir !== dir ? BEND_PENALTY : 0);
      let hit = false, near = false;
      for (const obs of nDir === 0 ? obsAtY[iy] : obsAtX[ix]) {
        if (axisSegmentIntersectsRectInterior(curPt, nxtPt, obs, 0.5)) { hit = true; break; }
        if (!near && axisSegmentIntersectsRectInterior(curPt, nxtPt, obs, -CLEARANCE)) near = true;
      }
      cost += hit ? OBSTACLE_PENALTY : near ? TIGHT_GAP_PENALTY : 0;
      if (ix === sIx && iy === sIy && dx === -n1.x && dy === -n1.y) cost += BEND_PENALTY * 2;
      if (nix === eIx && niy === eIy && dx === n2.x && dy === n2.y) cost += BEND_PENALTY * 2;

      if (g + cost < dist[ns]) {
        dist[ns] = g + cost;
        prev[ns] = s;
        push(ns, g + cost + Math.abs(xs[nix] - gx) + Math.abs(ys[niy] - gy));
      }
    }
  }

  let cur = dist[endSame] <= dist[endOther] + BEND_PENALTY ? endSame : endOther;
  const out: Point[] = [];
  if (Number.isFinite(dist[cur])) {
    while (cur !== -1) {
      const cell = cur >> 1, iy = Math.floor(cell / cols);
      out.push({ x: xs[cell - iy * cols], y: ys[iy] });
      cur = prev[cur];
    }
    out.reverse();
  }
  return out;
}

/** Orthogonal (Manhattan) router with fast paths + obstacle-avoiding visibility-grid A*. */
export function routeOrthogonalPoints(
  fromRect: Rect,
  fromSide: ConnectionSide,
  toRect: Rect,
  toSide: ConnectionSide,
  options?: { fromT?: number; toT?: number; fromRadius?: number; toRadius?: number; obstacles?: readonly Rect[] },
): Point[] {
  const fromT = options?.fromT ?? DEFAULT_PORT_T;
  const toT = options?.toT ?? DEFAULT_PORT_T;
  const p1 = getWidgetPortPoint(fromRect, fromSide, fromT, options?.fromRadius ?? 0);
  const p2 = getWidgetPortPoint(toRect, toSide, toT, options?.toRadius ?? 0);
  const b1 = getWidgetPortPoint(fromRect, fromSide, fromT, 0);
  const b2 = getWidgetPortPoint(toRect, toSide, toT, 0);
  const n1 = getSideNormal(fromSide);
  const n2 = getSideNormal(toSide);

  const { obstacles, minX, minY, maxX, maxY } = collectObstacles(fromRect, toRect, b1, b2, n1, n2, options?.obstacles);
  const isOpposite = n1.x === -n2.x && n1.y === -n2.y;
  const isSameSide = n1.x === n2.x && n1.y === n2.y;
  const isPerp = n1.x * n2.x + n1.y * n2.y === 0;

  // Fast paths: straight, 1-bend L, symmetric 2-bend Z, clean same-side U.
  if (isOpposite) {
    const aligned =
      (n1.x !== 0 && Math.abs(p1.y - p2.y) <= EPS && (b2.x - b1.x) * n1.x >= 0) ||
      (n1.y !== 0 && Math.abs(p1.x - p2.x) <= EPS && (b2.y - b1.y) * n1.y >= 0);
    if (aligned && !fastPathBlocked([b1, b2], fromRect, toRect, obstacles)) return [p1, p2];
  }
  if (isPerp) {
    const c: Point = n1.x !== 0 ? { x: p2.x, y: p1.y } : { x: p1.x, y: p2.y };
    if (
      (c.x - b1.x) * n1.x + (c.y - b1.y) * n1.y >= MIN_STUB &&
      (c.x - b2.x) * n2.x + (c.y - b2.y) * n2.y >= MIN_STUB &&
      !fastPathBlocked([b1, c, b2], fromRect, toRect, obstacles)
    ) {
      return simplifyOrthogonalPolyline([p1, c, p2]);
    }
  }
  if (isOpposite && (b2.x - b1.x) * n1.x + (b2.y - b1.y) * n1.y >= 2) {
    const m1 = n1.x !== 0 ? { x: (b1.x + b2.x) / 2, y: p1.y } : { x: p1.x, y: (b1.y + b2.y) / 2 };
    const m2 = n1.x !== 0 ? { x: (b1.x + b2.x) / 2, y: p2.y } : { x: p2.x, y: (b1.y + b2.y) / 2 };
    if (!fastPathBlocked([b1, m1, m2, b2], fromRect, toRect, obstacles)) return simplifyOrthogonalPolyline([p1, m1, m2, p2]);
  }
  if (isSameSide) {
    const ext =
      n1.x !== 0
        ? (n1.x > 0 ? Math.max(b1.x, b2.x) : Math.min(b1.x, b2.x)) + n1.x * ROUTE_STUB
        : (n1.y > 0 ? Math.max(b1.y, b2.y) : Math.min(b1.y, b2.y)) + n1.y * ROUTE_STUB;
    const u1: Point = n1.x !== 0 ? { x: ext, y: p1.y } : { x: p1.x, y: ext };
    const u2: Point = n1.x !== 0 ? { x: ext, y: p2.y } : { x: p2.x, y: ext };
    if (!fastPathBlocked([b1, u1, u2, b2], fromRect, toRect, obstacles)) {
      return simplifyOrthogonalPolyline([p1, u1, u2, p2]);
    }
  }

  // Visibility grid + A*.
  const st1 = adaptiveStub(b1, n1, obstacles, fromRect);
  const st2 = adaptiveStub(b2, n2, obstacles, toRect);
  const s1: Point = { x: b1.x + n1.x * st1, y: b1.y + n1.y * st1 };
  const s2: Point = { x: b2.x + n2.x * st2, y: b2.y + n2.y * st2 };

  let gridObs: readonly Rect[] = obstacles;
  if (obstacles.length > MAX_GRID_OBSTACLES) {
    const mx = (b1.x + b2.x) / 2, my = (b1.y + b2.y) / 2;
    const pinned = obstacles.filter((r) => (isNonEmptyRect(fromRect) && sameRectApprox(r, fromRect)) || (isNonEmptyRect(toRect) && sameRectApprox(r, toRect)));
    const rest = obstacles
      .filter((r) => !pinned.includes(r))
      .sort((a, b) => Math.abs(a.x + a.width / 2 - mx) + Math.abs(a.y + a.height / 2 - my) - (Math.abs(b.x + b.width / 2 - mx) + Math.abs(b.y + b.height / 2 - my)));
    gridObs = [...pinned, ...rest.slice(0, Math.max(0, MAX_GRID_OBSTACLES - pinned.length))];
  }

  const rawXs = [s1.x, s2.x, (s1.x + s2.x) / 2, minX - BOX_PAD, maxX + BOX_PAD];
  const rawYs = [s1.y, s2.y, (s1.y + s2.y) / 2, minY - BOX_PAD, maxY + BOX_PAD];
  for (const r of gridObs) {
    rawXs.push(r.x - BOX_PAD, r.x + r.width + BOX_PAD);
    rawYs.push(r.y - BOX_PAD, r.y + r.height + BOX_PAD);
  }
  if (isNonEmptyRect(fromRect) && isNonEmptyRect(toRect)) {
    if (fromRect.x + fromRect.width < toRect.x) rawXs.push((fromRect.x + fromRect.width + toRect.x) / 2);
    else if (toRect.x + toRect.width < fromRect.x) rawXs.push((toRect.x + toRect.width + fromRect.x) / 2);
    if (fromRect.y + fromRect.height < toRect.y) rawYs.push((fromRect.y + fromRect.height + toRect.y) / 2);
    else if (toRect.y + toRect.height < fromRect.y) rawYs.push((toRect.y + toRect.height + fromRect.y) / 2);
  }

  const tight = BOX_PAD * 2;
  for (let i = 0; i < gridObs.length; i++) {
    const a = gridObs[i];
    for (let j = i + 1; j < gridObs.length; j++) {
      const b = gridObs[j];
      if (a.y + a.height + tight >= b.y && b.y + b.height + tight >= a.y) {
        if (b.x >= a.x + a.width && b.x - (a.x + a.width) < tight) rawXs.push((a.x + a.width + b.x) / 2);
        else if (a.x >= b.x + b.width && a.x - (b.x + b.width) < tight) rawXs.push((b.x + b.width + a.x) / 2);
      }
      if (a.x + a.width + tight >= b.x && b.x + b.width + tight >= a.x) {
        if (b.y >= a.y + a.height && b.y - (a.y + a.height) < tight) rawYs.push((a.y + a.height + b.y) / 2);
        else if (a.y >= b.y + b.height && a.y - (b.y + b.height) < tight) rawYs.push((b.y + b.height + a.y) / 2);
      }
    }
  }

  const xs = dedupeSorted(rawXs, EPS, [s1.x, s2.x]);
  const ys = dedupeSorted(rawYs, EPS, [s1.y, s2.y]);
  const nearest = (arr: readonly number[], v: number) => arr.reduce((bi, x, i) => (Math.abs(x - v) < Math.abs(arr[bi] - v) ? i : bi), 0);
  const grid = runAStar(xs, ys, nearest(xs, s1.x), nearest(ys, s1.y), nearest(xs, s2.x), nearest(ys, s2.y), n1, n2, obstacles);
  return simplifyOrthogonalPolyline([p1, b1, s1, ...grid, s2, b2, p2]);
}

function applyManualWaypoints(p1: Point, fromSide: ConnectionSide, p2: Point, toSide: ConnectionSide, waypoints: readonly Point[]): Point[] | null {
  const wps = waypoints.map((p) => ({ x: p.x, y: p.y }));
  const fH = fromSide === "left" || fromSide === "right";
  const tH = toSide === "left" || toSide === "right";
  if (wps.length === 1) {
    if (fH === tH) return null;
    wps[0] = fH ? { x: p2.x, y: p1.y } : { x: p1.x, y: p2.y };
  } else {
    if (fH) wps[0].y = p1.y; else wps[0].x = p1.x;
    if (tH) wps[wps.length - 1].y = p2.y; else wps[wps.length - 1].x = p2.x;
  }
  const full = [p1, ...wps, p2];
  for (let i = 0; i < full.length - 1; i++) {
    if (Math.abs(full[i + 1].x - full[i].x) > 0.75 && Math.abs(full[i + 1].y - full[i].y) > 0.75) return null;
  }
  return simplifyOrthogonalPolyline(full);
}

function isManualBlocked(
  pts: readonly Point[],
  fromRect: Rect,
  fromSide: ConnectionSide,
  toRect: Rect,
  toSide: ConnectionSide,
  fromT: number,
  toT: number,
  fromR: number,
  toR: number,
  obstacles?: readonly Rect[],
) {
  if (pts.length < 2) return false;
  const b1 = getWidgetPortPoint(fromRect, fromSide, fromT, 0);
  const b2 = getWidgetPortPoint(toRect, toSide, toT, 0);
  const test = pts.map((p) => ({ x: p.x, y: p.y }));
  const snapEnd = (i: number, adj: number, rect: Rect, b: Point, side: ConnectionSide, rad: number) => {
    if (rad <= 0 || !isNonEmptyRect(rect)) return;
    const n = getSideNormal(side);
    const aligned = n.x !== 0 ? Math.abs(test[adj].y - b.y) <= 0.75 : Math.abs(test[adj].x - b.x) <= 0.75;
    if (aligned && (test[adj].x - b.x) * n.x + (test[adj].y - b.y) * n.y >= -0.25) test[i] = b;
  };
  snapEnd(0, 1, fromRect, b1, fromSide, fromR);
  snapEnd(test.length - 1, test.length - 2, toRect, b2, toSide, toR);

  if ((isNonEmptyRect(fromRect) && polylineHitsRects(test, [fromRect])) || (isNonEmptyRect(toRect) && polylineHitsRects(test, [toRect]))) return true;
  return Boolean(
    obstacles?.some(
      (r) => isNonEmptyRect(r) && !sameRectApprox(r, fromRect) && !sameRectApprox(r, toRect) && !pointStrictlyInsideRect(b1, r) && !pointStrictlyInsideRect(b2, r) && polylineHitsRects(test, [r]),
    ),
  );
}

const TAP_ANCHOR_MARGIN = 6;

export interface TapAnchorPoint {
  point: Point;
  translateWithDrag?: boolean;
  parentPoints?: readonly Point[];
}

export interface TapAnchorSpec {
  from?: TapAnchorPoint;
  to?: TapAnchorPoint;
}

function samePolyline(a: readonly Point[] | undefined, b: readonly Point[] | undefined): boolean {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (Math.abs(a[i].x - b[i].x) > 0.25 || Math.abs(a[i].y - b[i].y) > 0.25) return false;
  }
  return true;
}

function resolveAnchoredTapT(
  parentPts: readonly Point[],
  currentT: number,
  anchor: TapAnchorPoint | undefined,
  dragDelta?: { dx: number; dy: number },
): number {
  if (!anchor || parentPts.length < 2 || samePolyline(parentPts, anchor.parentPoints)) return currentT;
  const targetPt =
    anchor.translateWithDrag && dragDelta
      ? { x: anchor.point.x + dragDelta.dx, y: anchor.point.y + dragDelta.dy }
      : anchor.point;
  return projectPointToPolylineT(parentPts, targetPt, { margin: TAP_ANCHOR_MARGIN });
}

/** Captures current world positions of tap endpoints so junctions stay put when their parent line changes length or detours. */
export function captureTapAnchors(
  connections: readonly SchematicConnection[],
  routes: ReadonlyMap<string, readonly Point[]>,
  options: {
    movingWidgetIds?: ReadonlySet<string>;
    changedConnectionIds?: ReadonlySet<string>;
  },
): Map<string, TapAnchorSpec> {
  const anchors = new Map<string, TapAnchorSpec>();
  if (connections.length === 0) return anchors;

  const moving = options.movingWidgetIds;
  const changedConns = options.changedConnectionIds;
  const hasMoving = Boolean(moving?.size);
  if (!hasMoving && !changedConns?.size) return anchors;

  const isFullyMoved = hasMoving
    ? createTapGraphEvaluator(connections, (id) => moving!.has(id), "every")
    : null;

  for (const conn of connections) {
    if (isFullyMoved?.(conn.id)) continue;
    const spec: TapAnchorSpec = {};
    for (const end of ["from", "to"] as const) {
      const ep = conn[end];
      if (!isTapEndpoint(ep)) continue;
      // Moving any widget can detour any line as an obstacle; segment edits only alter changedConnectionIds.
      if (!hasMoving && !changedConns?.has(ep.connectionId)) continue;
      const parentPts = routes.get(ep.connectionId);
      const sampled = parentPts ? samplePolylineAtT(parentPts, ep.t) : null;
      if (!sampled) continue;
      const other = end === "from" ? conn.to : conn.from;
      const otherMoves = Boolean(
        hasMoving &&
          (isTapEndpoint(other) ? isFullyMoved?.(other.connectionId) : moving!.has(other.widgetId)),
      );
      spec[end] = { point: sampled.point, translateWithDrag: otherMoves, parentPoints: parentPts };
    }
    if (spec.from || spec.to) anchors.set(conn.id, spec);
  }
  return anchors;
}

/** Persists re-projected tap `t` values onto updated parent routes so junctions keep their world coordinates after edits. */
export function reanchorTapConnections(
  connections: readonly SchematicConnection[],
  tapAnchors: ReadonlyMap<string, TapAnchorSpec>,
  nextRoutes: ReadonlyMap<string, readonly Point[]>,
  dragDelta?: { dx: number; dy: number },
): SchematicConnection[] {
  if (tapAnchors.size === 0 || connections.length === 0) return connections as SchematicConnection[];
  let changed = false;
  const next = connections.map((conn) => {
    const spec = tapAnchors.get(conn.id);
    if (!spec) return conn;
    let nextFrom = conn.from;
    let nextTo = conn.to;
    let updated = false;

    for (const end of ["from", "to"] as const) {
      const anchor = spec[end];
      const ep = conn[end];
      if (!anchor || !isTapEndpoint(ep)) continue;
      const parentPts = nextRoutes.get(ep.connectionId);
      if (!parentPts || parentPts.length < 2) continue;
      const nextT = resolveAnchoredTapT(parentPts, ep.t, anchor, dragDelta);
      if (Math.abs(nextT - ep.t) >= 1e-4) {
        const nextEp = { kind: "tap" as const, connectionId: ep.connectionId, t: nextT };
        if (end === "from") nextFrom = nextEp;
        else nextTo = nextEp;
        updated = true;
      }
    }

    if (!updated) return conn;
    changed = true;
    return { ...conn, from: nextFrom, to: nextTo };
  });
  return changed ? next : (connections as SchematicConnection[]);
}

/** Topologically resolves polylines for all connections including chained taps, waypoints, and obstacles. */
export function resolveAllConnectionRoutes(
  connections: readonly SchematicConnection[],
  getWidgetRect: (widgetId: string) => Rect | null,
  options?: {
    getWidgetRadius?: (widgetId: string) => number;
    getWidgetDefaultT?: (widgetId: string, side: ConnectionSide) => number;
    waypointOverrides?: ReadonlyMap<string, readonly Point[]>;
    dragMove?: { movedWidgetIds: ReadonlySet<string>; dx: number; dy: number };
    tapAnchors?: ReadonlyMap<string, TapAnchorSpec>;
    obstacleRects?: readonly Rect[];
  },
): Map<string, Point[]> {
  const routes = new Map<string, Point[]>();
  if (connections.length === 0) return routes;

  const byId = new Map(connections.map((c) => [c.id, c]));
  const visiting = new Set<string>();
  const dragMove = options?.dragMove;
  const isFullyMoved =
    dragMove && (dragMove.dx !== 0 || dragMove.dy !== 0)
      ? createTapGraphEvaluator(connections, (id) => dragMove.movedWidgetIds.has(id), "every")
      : null;

  const resolveEp = (ep: SchematicConnection["from"], connId: string, end: "from" | "to") => {
    if (isTapEndpoint(ep)) {
      const parentPts = resolve(ep.connectionId);
      const effectiveT = resolveAnchoredTapT(parentPts, ep.t, options?.tapAnchors?.get(connId)?.[end], dragMove);
      const s = samplePolylineAtT(parentPts, effectiveT);
      return s
        ? { rect: { x: s.point.x, y: s.point.y, width: 0, height: 0 }, point: s.point, side: null as ConnectionSide | null, t: DEFAULT_PORT_T, radius: 0, tapOri: s.orientation as GuideOrientation | null }
        : null;
    }
    const r = getWidgetRect(ep.widgetId);
    if (!r) return null;
    const defaultT = options?.getWidgetDefaultT?.(ep.widgetId, ep.side) ?? DEFAULT_PORT_T;
    const t = getEndpointT(ep, defaultT), radius = options?.getWidgetRadius?.(ep.widgetId) ?? 0;
    return { rect: r, point: getWidgetPortPoint(r, ep.side, t, radius), side: ep.side as ConnectionSide | null, t, radius, tapOri: null as GuideOrientation | null };
  };

  const resolve = (id: string): Point[] => {
    const cached = routes.get(id);
    if (cached) return cached;
    if (visiting.has(id)) return [];
    const conn = byId.get(id);
    if (!conn) return [];
    visiting.add(id);
    const from = resolveEp(conn.from, id, "from");
    const to = resolveEp(conn.to, id, "to");
    visiting.delete(id);
    if (!from || !to) { routes.set(id, []); return []; }

    let wps = options?.waypointOverrides?.get(id) ?? conn.waypoints;
    if (wps?.length && !options?.waypointOverrides?.has(id) && dragMove && isFullyMoved?.(id)) {
      wps = wps.map((p) => ({ x: p.x + dragMove.dx, y: p.y + dragMove.dy }));
    }

    const fromSide = from.side ?? (from.tapOri ? inferTapSide(from.point, from.tapOri, wps?.[0] ?? to.point) : null);
    const toSide = to.side ?? (to.tapOri ? inferTapSide(to.point, to.tapOri, wps?.length ? wps[wps.length - 1] : from.point) : null);
    if (!fromSide || !toSide) { routes.set(id, []); return []; }

    const manual = wps?.length ? applyManualWaypoints(from.point, fromSide, to.point, toSide, wps) : null;
    const result =
      manual && !isManualBlocked(manual, from.rect, fromSide, to.rect, toSide, from.t, to.t, from.radius, to.radius, options?.obstacleRects)
        ? manual
        : routeOrthogonalPoints(from.rect, fromSide, to.rect, toSide, {
            fromT: from.t,
            toT: to.t,
            fromRadius: from.radius,
            toRadius: to.radius,
            obstacles: options?.obstacleRects,
          });
    routes.set(id, result);
    return result;
  };

  for (const conn of connections) resolve(conn.id);
  return routes;
}

/** Routes a live draft orthogonal connection preview from a fixed port/tap to a snapped target or free cursor. */
export function routeDraftPoints(
  fromRect: Rect,
  fromSide: ConnectionSide,
  cursor: Point,
  target?: { rect: Rect; side: ConnectionSide; t?: number; borderRadius?: number } | null,
  fromOptions?: { t?: number; borderRadius?: number; obstacles?: readonly Rect[] },
): Point[] {
  const fromT = fromOptions?.t ?? DEFAULT_PORT_T;
  const fromRadius = fromOptions?.borderRadius ?? 0;
  const obstacles = fromOptions?.obstacles;
  if (target) {
    return routeOrthogonalPoints(fromRect, fromSide, target.rect, target.side, {
      fromT,
      toT: target.t,
      fromRadius,
      toRadius: target.borderRadius,
      obstacles,
    });
  }

  const p1 = getWidgetPortPoint(fromRect, fromSide, fromT, fromRadius);
  const b1 = getWidgetPortPoint(fromRect, fromSide, fromT, 0);
  const n1 = getSideNormal(fromSide);

  if ((cursor.x - b1.x) * n1.x + (cursor.y - b1.y) * n1.y >= 0) {
    const corner: Point = n1.x !== 0 ? { x: cursor.x, y: p1.y } : { x: p1.x, y: cursor.y };
    const testPts = simplifyOrthogonalPolyline([b1, corner, cursor]);
    const blocked = obstacles?.some(
      (r) =>
        isNonEmptyRect(r) &&
        !(isNonEmptyRect(fromRect) && sameRectApprox(r, fromRect)) &&
        !pointStrictlyInsideRect(b1, r) &&
        !pointStrictlyInsideRect(cursor, r) &&
        polylineHitsRects(testPts, [r], -1),
    );
    if (!blocked) return simplifyOrthogonalPolyline([p1, corner, cursor]);
  }

  const dx = cursor.x - b1.x, dy = cursor.y - b1.y;
  const cursorSide: ConnectionSide = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? "left" : "right") : dy >= 0 ? "top" : "bottom";
  return routeOrthogonalPoints(fromRect, fromSide, { x: cursor.x, y: cursor.y, width: 0, height: 0 }, cursorSide, {
    fromT,
    fromRadius,
    obstacles,
  });
}
