import { hitTestWidget, samplePolylineAtT } from "./geometry.ts";
import { makeGuide, mergeAlignmentGuides } from "./snap.ts";
import {
  CONNECTION_SIDES,
  getConnectionStrokeWidth,
  getWidgetDefaultPortT,
  getWidgetPortRadius,
  type AlignmentGuide,
  type ConnectionEndpoint,
  type ConnectionSide,
  type GuideOrientation,
  type Point,
  type Rect,
  type SchematicConnection,
  type SchematicWidget,
  type TapConnectionEndpoint,
  type TapNode,
  type WidgetConnectionEndpoint,
} from "./types.ts";

export const DEFAULT_PORT_T = 0.5;
const PORT_T_EPS = 1e-4;

export const getEndpointT = (ep: WidgetConnectionEndpoint, defaultT = DEFAULT_PORT_T) => ep.t ?? defaultT;

function clampPortT(t: number | undefined): number | undefined {
  if (t === undefined || !Number.isFinite(t)) return undefined;
  return Math.max(0.01, Math.min(0.99, Math.round(t * 10000) / 10000));
}

export function normalizePortT(t: number | undefined, defaultT = DEFAULT_PORT_T): number | undefined {
  const clamped = clampPortT(t);
  if (clamped === undefined) return undefined;
  return Math.abs(clamped - defaultT) < PORT_T_EPS ? undefined : clamped;
}

export const isTapEndpoint = (ep: ConnectionEndpoint): ep is TapConnectionEndpoint => ep.kind === "tap";
export const isWidgetEndpoint = (ep: ConnectionEndpoint): ep is WidgetConnectionEndpoint => ep.kind !== "tap";

export function cloneEndpoint(ep: ConnectionEndpoint, defaultT?: number): ConnectionEndpoint {
  if (isTapEndpoint(ep)) return { kind: "tap", connectionId: ep.connectionId, t: ep.t };
  const t = defaultT !== undefined ? normalizePortT(ep.t, defaultT) : clampPortT(ep.t);
  return t !== undefined ? { widgetId: ep.widgetId, side: ep.side, t } : { widgetId: ep.widgetId, side: ep.side };
}

export const getSideNormal = (side: ConnectionSide): Point =>
  side === "top" ? { x: 0, y: -1 } : side === "right" ? { x: 1, y: 0 } : side === "bottom" ? { x: 0, y: 1 } : { x: -1, y: 0 };

export const inferTapSide = (tapPt: Point, ori: GuideOrientation, toward: Point): ConnectionSide =>
  ori === "horizontal" ? (toward.y <= tapPt.y ? "top" : "bottom") : toward.x <= tapPt.x ? "left" : "right";

export function getWidgetPortPoint(rect: Rect, side: ConnectionSide, t = DEFAULT_PORT_T, borderRadius = 0): Point {
  const r = Math.max(0, Math.min(borderRadius, rect.width / 2, rect.height / 2));
  const insetFor = (coord: number, start: number, span: number) => {
    if (r <= 0) return 0;
    const d = coord < start + r ? start + r - coord : coord > start + span - r ? coord - (start + span - r) : 0;
    return d > 0 ? r - Math.sqrt(Math.max(0, r * r - d * d)) : 0;
  };
  if (side === "top" || side === "bottom") {
    const x = rect.x + rect.width * t;
    const inset = insetFor(x, rect.x, rect.width);
    return { x, y: side === "top" ? rect.y + inset : rect.y + rect.height - inset };
  }
  const y = rect.y + rect.height * t;
  const inset = insetFor(y, rect.y, rect.height);
  return { x: side === "left" ? rect.x + inset : rect.x + rect.width - inset, y };
}

export function sameEndpoint(a: ConnectionEndpoint, b: ConnectionEndpoint): boolean {
  if (isTapEndpoint(a) && isTapEndpoint(b)) return a.connectionId === b.connectionId && Math.abs(a.t - b.t) < PORT_T_EPS;
  if (isWidgetEndpoint(a) && isWidgetEndpoint(b)) {
    if (a.widgetId !== b.widgetId || a.side !== b.side) return false;
    if (a.t === undefined && b.t === undefined) return true;
    if (a.t === undefined || b.t === undefined) return false;
    return Math.abs(a.t - b.t) < PORT_T_EPS;
  }
  return false;
}

export const sameConnectionEndpoints = (aF: ConnectionEndpoint, aT: ConnectionEndpoint, bF: ConnectionEndpoint, bT: ConnectionEndpoint) =>
  (sameEndpoint(aF, bF) && sameEndpoint(aT, bT)) || (sameEndpoint(aF, bT) && sameEndpoint(aT, bF));

/** Memoized, cycle-safe evaluator over connection tap dependency DAGs. */
export function createTapGraphEvaluator(
  connections: readonly SchematicConnection[],
  widgetPredicate: (widgetId: string) => boolean,
  combine: "every" | "some",
): (connectionId: string) => boolean {
  const byId = new Map(connections.map((c) => [c.id, c]));
  const memo = new Map<string, boolean>();
  const visiting = new Set<string>();
  const evalConn = (id: string): boolean => {
    const cached = memo.get(id);
    if (cached !== undefined) return cached;
    if (visiting.has(id)) return false;
    const conn = byId.get(id);
    if (!conn) return false;
    visiting.add(id);
    const f = isTapEndpoint(conn.from) ? evalConn(conn.from.connectionId) : widgetPredicate(conn.from.widgetId);
    const t = isTapEndpoint(conn.to) ? evalConn(conn.to.connectionId) : widgetPredicate(conn.to.widgetId);
    visiting.delete(id);
    const res = combine === "every" ? f && t : f || t;
    memo.set(id, res);
    return res;
  };
  return evalConn;
}

export function wouldCreateTapCycle(sourceId: string | undefined, targetId: string, connections: readonly SchematicConnection[]): boolean {
  if (!sourceId) return false;
  if (sourceId === targetId) return true;
  const byId = new Map(connections.map((c) => [c.id, c]));
  const seen = new Set<string>();
  const stack = [targetId];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (id === sourceId) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    const c = byId.get(id);
    if (!c) continue;
    if (isTapEndpoint(c.from)) stack.push(c.from.connectionId);
    if (isTapEndpoint(c.to)) stack.push(c.to.connectionId);
  }
  return false;
}

export function isValidConnectionTarget(
  anchor: ConnectionEndpoint,
  candidate: ConnectionEndpoint,
  existing: readonly SchematicConnection[],
  ignoreId?: string,
): boolean {
  if (sameEndpoint(anchor, candidate)) return false;
  if (isTapEndpoint(candidate) && wouldCreateTapCycle(ignoreId, candidate.connectionId, existing)) return false;
  if (isTapEndpoint(anchor) && isTapEndpoint(candidate) && anchor.connectionId === candidate.connectionId) return false;
  return !existing.some((c) => c.id !== ignoreId && sameConnectionEndpoints(anchor, candidate, c.from, c.to));
}

export function getWidgetCustomPorts(
  connections: readonly SchematicConnection[],
  widgetIds?: ReadonlySet<string>,
  getDefaultT?: (widgetId: string, side: ConnectionSide) => number,
) {
  const byWidget = new Map<string, WidgetConnectionEndpoint[]>();
  for (const conn of connections) {
    for (const ep of [conn.from, conn.to]) {
      if (!isWidgetEndpoint(ep)) continue;
      const t = getDefaultT ? normalizePortT(ep.t, getDefaultT(ep.widgetId, ep.side)) : clampPortT(ep.t);
      if (t === undefined || (widgetIds && !widgetIds.has(ep.widgetId))) continue;
      let list = byWidget.get(ep.widgetId);
      if (!list) byWidget.set(ep.widgetId, (list = []));
      if (!list.some((e) => e.side === ep.side && Math.abs((e.t ?? DEFAULT_PORT_T) - t) < 1e-3)) {
        list.push({ widgetId: ep.widgetId, side: ep.side, t });
      }
    }
  }
  return byWidget;
}

export function hitTestWidgetPort(
  widgets: readonly SchematicWidget[],
  candidateIds: ReadonlySet<string>,
  world: Point,
  measure: (w: SchematicWidget) => Rect,
  hitR: number,
  connections?: readonly SchematicConnection[],
): (WidgetConnectionEndpoint & { point: Point }) | null {
  if (candidateIds.size === 0) return null;
  const byId = new Map(widgets.map((w) => [w.id, w]));
  const customs = connections
    ? getWidgetCustomPorts(connections, candidateIds, (id, side) => getWidgetDefaultPortT(byId.get(id), side))
    : null;
  const r2 = hitR * hitR;
  let best: (WidgetConnectionEndpoint & { point: Point }) | null = null;
  let bestD2 = r2 + 1e-9;

  for (let i = widgets.length - 1; i >= 0; i--) {
    const w = widgets[i];
    if (!candidateIds.has(w.id)) continue;
    const rect = measure(w);
    if (world.x < rect.x - hitR || world.x > rect.x + rect.width + hitR || world.y < rect.y - hitR || world.y > rect.y + rect.height + hitR) continue;
    const rad = getWidgetPortRadius(w);
    const ports: WidgetConnectionEndpoint[] = [...CONNECTION_SIDES.map((side) => ({ widgetId: w.id, side })), ...(customs?.get(w.id) ?? [])];
    for (const ep of ports) {
      const pt = getWidgetPortPoint(rect, ep.side, getEndpointT(ep, getWidgetDefaultPortT(w, ep.side)), rad);
      const d2 = (world.x - pt.x) ** 2 + (world.y - pt.y) ** 2;
      if (d2 <= r2 && d2 < bestD2) { bestD2 = d2; best = { ...ep, point: pt }; }
    }
  }
  return best;
}

export function collectPolylineAxisTargets(routes: readonly (readonly Point[])[], isHoriz: boolean) {
  const targets: { value: number; anchors: number[] }[] = [];
  for (const pts of routes) {
    if (pts.length < 2) continue;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      if (isHoriz ? Math.abs(a.y - b.y) <= 0.5 && Math.abs(b.x - a.x) > 0.5 : Math.abs(a.x - b.x) <= 0.5 && Math.abs(b.y - a.y) > 0.5) {
        targets.push({ value: isHoriz ? (a.y + b.y) / 2 : (a.x + b.x) / 2, anchors: isHoriz ? [a.x, b.x] : [a.y, b.y] });
      }
    }
    for (const p of [pts[0], pts[pts.length - 1]]) targets.push({ value: isHoriz ? p.y : p.x, anchors: [isHoriz ? p.x : p.y] });
  }
  return targets;
}

/** Nearest valid perimeter attachment (4-tier magnetic snap: anchor, custom ports, other wires, face center). */
export function findNearestWidgetPerimeterTarget(
  widgets: readonly SchematicWidget[],
  world: Point,
  measure: (w: SchematicWidget) => Rect,
  snapR: number,
  anchor: ConnectionEndpoint,
  existing: readonly SchematicConnection[],
  options?: {
    ignoreConnectionId?: string;
    anchorPoint?: Point | null;
    alignThresholdWorld?: number;
    centerSnapThresholdWorld?: number;
    otherRoutes?: readonly (readonly Point[])[];
  },
): (WidgetConnectionEndpoint & { point: Point }) | null {
  const alignTol = options?.alignThresholdWorld ?? 0;
  const centerTol = options?.centerSnapThresholdWorld ?? alignTol;
  const anchorPt = options?.anchorPoint ?? null;
  const otherVert = alignTol > 0 && options?.otherRoutes?.length ? collectPolylineAxisTargets(options.otherRoutes, false) : null;
  const otherHoriz = alignTol > 0 && options?.otherRoutes?.length ? collectPolylineAxisTargets(options.otherRoutes, true) : null;
  const byId = new Map(widgets.map((w) => [w.id, w]));
  const customs = getWidgetCustomPorts(existing, undefined, (id, side) => getWidgetDefaultPortT(byId.get(id), side));
  const sameSideGuard = Math.max(20, snapR * 1.5);

  let best: (WidgetConnectionEndpoint & { point: Point }) | null = null;
  let bestDist = snapR + 1e-9;

  for (let i = widgets.length - 1; i >= 0; i--) {
    const w = widgets[i];
    const rect = measure(w);
    if (world.x < rect.x - snapR || world.x > rect.x + rect.width + snapR || world.y < rect.y - snapR || world.y > rect.y + rect.height + snapR) continue;
    const rad = getWidgetPortRadius(w);
    const cornerCut = Math.max(0, Math.min(rad, rect.width / 2, rect.height / 2)) * (1 - Math.SQRT1_2);
    const widgetCustoms = customs.get(w.id);

    for (const side of CONNECTION_SIDES) {
      const horiz = side === "top" || side === "bottom";
      const len = horiz ? rect.width : rect.height;
      if (len <= 2) continue;
      const defaultT = getWidgetDefaultPortT(w, side);
      const effectiveCenterTol = Math.min(centerTol, len * 0.25);
      const start = horiz ? rect.x : rect.y;
      const minT = Math.min(0.49, Math.max(Math.min(0.1, 4 / len), cornerCut / len));
      const clampedT = Math.max(minT, Math.min(1 - minT, ((horiz ? world.x : world.y) - start) / len));
      const rawPt = getWidgetPortPoint(rect, side, clampedT, rad);
      const dist = Math.hypot(world.x - rawPt.x, world.y - rawPt.y);
      if (dist > snapR || dist >= bestDist) continue;

      const rawC = horiz ? rawPt.x : rawPt.y;
      const snapToCoord = (coord: number, tol: number) => {
        if (Math.abs(rawC - coord) > tol) return null;
        const t = (coord - start) / len;
        return t >= minT && t <= 1 - minT ? t : null;
      };

      const snappedT =
        (anchorPt && alignTol > 0 ? snapToCoord(horiz ? anchorPt.x : anchorPt.y, alignTol) : null) ??
        (alignTol > 0 && widgetCustoms
          ? widgetCustoms
              .filter((ep) => ep.side === side)
              .map((ep) => {
                const epT = getEndpointT(ep, defaultT);
                const epPt = getWidgetPortPoint(rect, side, epT, rad);
                return { t: epT, d: Math.hypot(rawPt.x - epPt.x, rawPt.y - epPt.y) };
              })
              .filter((c) => c.d <= alignTol)
              .sort((a, b) => a.d - b.d)[0]?.t ?? null
          : null) ??
        (alignTol > 0 && (horiz ? otherVert : otherHoriz)
          ? (horiz ? otherVert! : otherHoriz!)
              .map((target) => ({ t: snapToCoord(target.value, alignTol), d: Math.abs(rawC - target.value) }))
              .filter((c): c is { t: number; d: number } => c.t !== null)
              .sort((a, b) => a.d - b.d)[0]?.t ?? null
          : null) ??
        (effectiveCenterTol > 0 && Math.abs(rawC - (start + len * defaultT)) <= effectiveCenterTol ? defaultT : clampedT);

      const normT = normalizePortT(snappedT, defaultT);
      const finalPt = getWidgetPortPoint(rect, side, normT ?? defaultT, rad);
      if (isWidgetEndpoint(anchor) && anchor.widgetId === w.id && anchor.side === side && anchorPt && Math.hypot(finalPt.x - anchorPt.x, finalPt.y - anchorPt.y) < sameSideGuard) {
        continue;
      }
      const cand: WidgetConnectionEndpoint = normT !== undefined ? { widgetId: w.id, side, t: normT } : { widgetId: w.id, side };
      if (!isValidConnectionTarget(anchor, cand, existing, options?.ignoreConnectionId)) continue;
      bestDist = dist;
      best = { ...cand, point: finalPt };
    }
  }
  return best;
}

export function resolveHoverTarget(
  widgets: readonly SchematicWidget[],
  world: Point,
  measure: (w: SchematicWidget) => Rect,
  { selectedWidgetIds, currentHoveredWidgetId, borderTolerance, portHitRadius, connections }: {
    selectedWidgetIds: ReadonlySet<string>;
    currentHoveredWidgetId: string | null;
    borderTolerance: number;
    portHitRadius: number;
    connections?: readonly SchematicConnection[];
  },
): { hoveredWidgetId: string | null; hoveredPort: WidgetConnectionEndpoint | null } {
  const strip = (p: (WidgetConnectionEndpoint & { point: Point }) | null): WidgetConnectionEndpoint | null =>
    p ? (p.t !== undefined ? { widgetId: p.widgetId, side: p.side, t: p.t } : { widgetId: p.widgetId, side: p.side }) : null;
  const activeIds = new Set<string>(selectedWidgetIds);
  if (currentHoveredWidgetId) activeIds.add(currentHoveredWidgetId);

  const activePort = hitTestWidgetPort(widgets, activeIds, world, measure, portHitRadius, connections);
  if (activePort) return { hoveredWidgetId: activePort.widgetId, hoveredPort: strip(activePort) };

  const hit = hitTestWidget(widgets, world, measure, borderTolerance);
  return hit
    ? { hoveredWidgetId: hit.id, hoveredPort: strip(hitTestWidgetPort(widgets, new Set([hit.id]), world, measure, portHitRadius, connections)) }
    : { hoveredWidgetId: null, hoveredPort: null };
}

export function getExistingTapNodes(connections: readonly SchematicConnection[], routes: ReadonlyMap<string, readonly Point[]>): TapNode[] {
  const nodes: TapNode[] = [];
  for (const conn of connections) {
    for (const ep of [conn.from, conn.to]) {
      if (!isTapEndpoint(ep)) continue;
      const sampled = routes.get(ep.connectionId) ? samplePolylineAtT(routes.get(ep.connectionId)!, ep.t) : null;
      if (sampled && !nodes.some((n) => (n.connectionId === ep.connectionId && Math.abs(n.t - ep.t) < 1e-3) || Math.hypot(n.point.x - sampled.point.x, n.point.y - sampled.point.y) < 2)) {
        nodes.push({ kind: "tap", connectionId: ep.connectionId, t: ep.t, point: sampled.point, orientation: sampled.orientation });
      }
    }
  }
  return nodes;
}

export function findNearestTapNode(tapNodes: readonly TapNode[], world: Point, radius: number, accept?: (n: TapNode) => boolean): TapNode | null {
  const r2 = radius * radius;
  let best: TapNode | null = null, bestD2 = r2 + 1e-9;
  for (const n of tapNodes) {
    if (accept && !accept(n)) continue;
    const d2 = (world.x - n.point.x) ** 2 + (world.y - n.point.y) ** 2;
    if (d2 <= r2 && d2 < bestD2) { bestD2 = d2; best = n; }
  }
  return best;
}

export const hitTestTapNode = (nodes: readonly TapNode[], world: Point, r: number) => findNearestTapNode(nodes, world, r);
export const findNearestTapNodeTarget = (
  nodes: readonly TapNode[],
  world: Point,
  r: number,
  anchor: ConnectionEndpoint,
  existing: readonly SchematicConnection[],
  ignoreId?: string,
) => findNearestTapNode(nodes, world, r, (n) => isValidConnectionTarget(anchor, { kind: "tap", connectionId: n.connectionId, t: n.t }, existing, ignoreId));

export function findNearestConnectionTapTarget(
  connections: readonly SchematicConnection[],
  routes: ReadonlyMap<string, readonly Point[]>,
  world: Point,
  snapR: number,
  options?: { anchor?: ConnectionEndpoint; anchorPoint?: Point | null; ignoreConnectionId?: string; alignThresholdWorld?: number },
): (TapConnectionEndpoint & { point: Point; orientation: GuideOrientation }) | null {
  let best: (TapConnectionEndpoint & { point: Point; orientation: GuideOrientation }) | null = null;
  let bestDist = snapR + 1e-9;
  const { anchor, anchorPoint = null, ignoreConnectionId: ignoreId, alignThresholdWorld: alignTol = 0 } = options ?? {};

  for (let i = connections.length - 1; i >= 0; i--) {
    const conn = connections[i];
    if (conn.id === ignoreId || wouldCreateTapCycle(ignoreId, conn.id, connections)) continue;
    if (anchor && isTapEndpoint(anchor) && anchor.connectionId === conn.id) continue;
    const pts = routes.get(conn.id);
    if (!pts || pts.length < 2) continue;

    let totalLen = 0;
    for (let j = 0; j < pts.length - 1; j++) totalLen += Math.hypot(pts[j + 1].x - pts[j].x, pts[j + 1].y - pts[j].y);
    if (totalLen <= 4) continue;

    let acc = 0;
    const margin = Math.min(totalLen * 0.08, 6);
    const tol = snapR + getConnectionStrokeWidth(conn) / 2;
    for (let j = 0; j < pts.length - 1; j++) {
      const a = pts[j], b = pts[j + 1], dx = b.x - a.x, dy = b.y - a.y, segLen = Math.hypot(dx, dy);
      if (segLen <= 1e-6) continue;
      const frac = Math.max(0, Math.min(1, ((world.x - a.x) * dx + (world.y - a.y) * dy) / (segLen * segLen)));
      let px = a.x + dx * frac, py = a.y + dy * frac;
      const dist = Math.hypot(world.x - px, world.y - py);
      if (dist <= tol && dist < bestDist) {
        const horiz = Math.abs(dx) >= Math.abs(dy);
        if (anchorPoint && alignTol > 0) {
          if (horiz && anchorPoint.x >= Math.min(a.x, b.x) && anchorPoint.x <= Math.max(a.x, b.x) && Math.abs(px - anchorPoint.x) <= alignTol) px = anchorPoint.x;
          else if (!horiz && anchorPoint.y >= Math.min(a.y, b.y) && anchorPoint.y <= Math.max(a.y, b.y) && Math.abs(py - anchorPoint.y) <= alignTol) py = anchorPoint.y;
        }
        const arc = Math.max(margin, Math.min(totalLen - margin, acc + Math.hypot(px - a.x, py - a.y)));
        const t = Math.max(0.01, Math.min(0.99, Math.round((arc / totalLen) * 10000) / 10000));
        const sampled = samplePolylineAtT(pts, t);
        if (sampled) { bestDist = dist; best = { kind: "tap", connectionId: conn.id, t, point: sampled.point, orientation: sampled.orientation }; }
      }
      acc += segLen;
    }
  }
  return best;
}

export function collectConnectionAlignPoints(connections: readonly SchematicConnection[], routes: ReadonlyMap<string, readonly Point[]>, movingIds: ReadonlySet<string>): Point[] {
  if (connections.length === 0) return [];
  const isAffected = createTapGraphEvaluator(connections, (id) => movingIds.has(id), "some");
  const points: Point[] = [];
  for (const conn of connections) {
    const pts = routes.get(conn.id);
    if (!pts || pts.length < 2) continue;
    const fMov = isTapEndpoint(conn.from) ? isAffected(conn.from.connectionId) : movingIds.has(conn.from.widgetId);
    const tMov = isTapEndpoint(conn.to) ? isAffected(conn.to.connectionId) : movingIds.has(conn.to.widgetId);
    if (fMov && !tMov) points.push(pts[pts.length - 1]);
    else if (tMov && !fMov) points.push(pts[0]);
    else if (!fMov && !tMov) {
      if (isTapEndpoint(conn.from)) points.push(pts[0]);
      if (isTapEndpoint(conn.to)) points.push(pts[pts.length - 1]);
    }
  }
  return points;
}

export function alignDraftCursorAndGuides({
  anchorPoint,
  cursor,
  snappedPoint,
  snapThresholdWorld,
  altKey = false,
  otherRoutes,
}: {
  anchorPoint: Point | null;
  cursor: Point;
  snappedPoint: Point | null;
  snapThresholdWorld: number;
  altKey?: boolean;
  otherRoutes?: readonly (readonly Point[])[];
}): { cursor: Point; guides: AlignmentGuide[] } {
  if (snappedPoint) {
    const guides: AlignmentGuide[] = [];
    if (anchorPoint) {
      if (Math.abs(snappedPoint.x - anchorPoint.x) <= 0.5 && Math.abs(snappedPoint.y - anchorPoint.y) > 1) {
        const g = makeGuide("vertical", "center", anchorPoint.x, [anchorPoint.y, snappedPoint.y]);
        if (g) guides.push(g);
      } else if (Math.abs(snappedPoint.y - anchorPoint.y) <= 0.5 && Math.abs(snappedPoint.x - anchorPoint.x) > 1) {
        const g = makeGuide("horizontal", "center", anchorPoint.y, [anchorPoint.x, snappedPoint.x]);
        if (g) guides.push(g);
      }
    }
    if (!altKey && otherRoutes?.length) {
      for (const isHoriz of [false, true] as const) {
        const coord = isHoriz ? snappedPoint.y : snappedPoint.x;
        const perp = isHoriz ? snappedPoint.x : snappedPoint.y;
        const matched = collectPolylineAxisTargets(otherRoutes, isHoriz)
          .filter((t) => Math.abs(t.value - coord) <= 0.6)
          .flatMap((t) => t.anchors.filter((a) => Math.abs(a - perp) > 1));
        if (matched.length > 0) {
          const g = makeGuide(isHoriz ? "horizontal" : "vertical", "center", coord, [perp, ...matched]);
          if (g && g.anchors.length >= 2) guides.push(g);
        }
      }
    }
    return { cursor: snappedPoint, guides: mergeAlignmentGuides(guides) };
  }

  if (!anchorPoint || altKey || snapThresholdWorld <= 0) return { cursor, guides: [] };
  const dx = Math.abs(cursor.x - anchorPoint.x), dy = Math.abs(cursor.y - anchorPoint.y);
  if (dx <= snapThresholdWorld && dy > 2) {
    const g = makeGuide("vertical", "center", anchorPoint.x, [anchorPoint.y, cursor.y]);
    return { cursor: { x: anchorPoint.x, y: cursor.y }, guides: g ? [g] : [] };
  }
  if (dy <= snapThresholdWorld && dx > 2) {
    const g = makeGuide("horizontal", "center", anchorPoint.y, [anchorPoint.x, cursor.x]);
    return { cursor: { x: cursor.x, y: anchorPoint.y }, guides: g ? [g] : [] };
  }
  return { cursor, guides: [] };
}
