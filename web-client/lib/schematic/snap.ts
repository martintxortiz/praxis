import { dedupeSorted, rectsIntersect, unionRects } from "./geometry.ts";
import {
  ARROW_NUDGE_SHIFT_STEP,
  ARROW_NUDGE_STEP,
  LIMITS,
  SCHEMATIC_STYLE,
  SNAP_THRESHOLD_PX,
  WIDGET_MIN_HEIGHT,
  getWidgetDefaultPortT,
  type AlignmentGuide,
  type DragAxisLock,
  type DragSession,
  type GuideKind,
  type GuideOrientation,
  type Point,
  type Rect,
  type ResizeHandleId,
  type ResizeHandleSpec,
  type SchematicWidget,
} from "./types.ts";

interface AxisStop {
  value: number;
  kind: GuideKind;
  anchors: readonly number[];
}

export interface ResizeDragOptions {
  minWidth?: number;
  minHeight?: number;
  mirror?: boolean;
  keepAspect?: boolean;
}

export function makeGuide(orientation: GuideOrientation, kind: GuideKind, position: number, rawAnchors: readonly number[]): AlignmentGuide | null {
  const anchors = dedupeSorted(rawAnchors, 0.1);
  return anchors.length > 0 ? { orientation, kind, position, start: anchors[0], end: anchors[anchors.length - 1], anchors } : null;
}

export function mergeAlignmentGuides(guides: readonly AlignmentGuide[]): AlignmentGuide[] {
  if (guides.length <= 1) return guides as AlignmentGuide[];
  const grouped = new Map<string, { orientation: GuideOrientation; kind: GuideKind; position: number; anchors: number[] }>();
  for (const g of guides) {
    const key = `${g.orientation}:${Math.round(g.position * 100)}`;
    const cur = grouped.get(key);
    if (!cur) grouped.set(key, { orientation: g.orientation, kind: g.kind, position: g.position, anchors: [...g.anchors] });
    else { if (g.kind === "edge") cur.kind = "edge"; cur.anchors.push(...g.anchors); }
  }
  return [...grouped.values()].flatMap((item) => {
    const g = makeGuide(item.orientation, item.kind, item.position, item.anchors);
    return g ? [g] : [];
  });
}

export function constrainDragDelta(dx: number, dy: number, lockAxis: boolean | DragAxisLock): { dx: number; dy: number; axis: DragAxisLock } {
  if (!lockAxis || (dx === 0 && dy === 0)) return { dx, dy, axis: null };
  const axis: DragAxisLock = lockAxis === true ? (Math.abs(dx) >= Math.abs(dy) ? "x" : "y") : lockAxis;
  return axis === "x" ? { dx, dy: 0, axis } : { dx: 0, dy, axis };
}

export function nudgeDeltaFromKey(key: string, shiftKey: boolean): { dx: number; dy: number } | null {
  const step = shiftKey ? ARROW_NUDGE_SHIFT_STEP : ARROW_NUDGE_STEP;
  if (key === "ArrowLeft") return { dx: -step, dy: 0 };
  if (key === "ArrowRight") return { dx: step, dy: 0 };
  if (key === "ArrowUp") return { dx: 0, dy: -step };
  if (key === "ArrowDown") return { dx: 0, dy: step };
  return null;
}

export function resizeRectFromDrag(origin: Rect, handle: ResizeHandleSpec, dx: number, dy: number, options: ResizeDragOptions = {}): Rect {
  const minW = options.minWidth ?? SCHEMATIC_STYLE.minWidth;
  const minH = options.minHeight ?? WIDGET_MIN_HEIGHT;
  const maxS = LIMITS.widgetMaxSize;
  const mirror = Boolean(options.mirror);

  if (options.keepAspect && origin.width > 0 && origin.height > 0) {
    const mult = mirror ? 2 : 1;
    const minScale = Math.max(minW / origin.width, minH / origin.height);
    const maxScale = Math.min(maxS / origin.width, maxS / origin.height);
    const sx = handle.xSign !== 0 ? (origin.width + mult * handle.xSign * dx) / origin.width : -Infinity;
    const sy = handle.ySign !== 0 ? (origin.height + mult * handle.ySign * dy) / origin.height : -Infinity;
    const scale = Math.max(Math.min(minScale, maxScale), Math.min(maxScale, handle.xSign || handle.ySign ? Math.max(sx, sy) : 1));
    const width = Math.max(minW, Math.min(maxS, Math.round(origin.width * scale)));
    const height = Math.max(minH, Math.min(maxS, Math.round(origin.height * scale)));
    const place = (p: number, s: number, ns: number, sign: -1 | 0 | 1) =>
      mirror || sign === 0 ? Math.round(p + s / 2 - ns / 2) : sign < 0 ? p + s - ns : p;
    return { x: place(origin.x, origin.width, width, handle.xSign), y: place(origin.y, origin.height, height, handle.ySign), width, height };
  }

  const axis = (pos: number, size: number, sign: -1 | 0 | 1, delta: number, min: number) => {
    if (sign === 0) return { pos, size };
    if (mirror) {
      const half = Math.round(sign * delta);
      const raw = size + 2 * half;
      if (raw >= min && raw <= maxS) return { pos: pos - half, size: raw };
      const ns = Math.max(min, Math.min(maxS, raw));
      return { pos: Math.round(pos + size / 2 - ns / 2), size: ns };
    }
    const ns = Math.max(min, Math.min(maxS, Math.round(size + sign * delta)));
    return { pos: sign < 0 ? pos + size - ns : pos, size: ns };
  };
  const rx = axis(origin.x, origin.width, handle.xSign, dx, minW);
  const ry = axis(origin.y, origin.height, handle.ySign, dy, minH);
  return { x: rx.pos, y: ry.pos, width: rx.size, height: ry.size };
}

export function roundResizedRect(rect: Rect, origin: Rect, handle: ResizeHandleSpec, { mirror = false, keepAspect = false } = {}): Rect {
  const width = Math.round(rect.width), height = Math.round(rect.height);
  const round = (v: number, p: number, s: number, ns: number, sign: -1 | 0 | 1) =>
    mirror || (keepAspect && sign === 0) ? Math.round(p + s / 2 - ns / 2) : sign < 0 ? Math.round(p + s) - ns : sign > 0 ? Math.round(p) : Math.round(v);
  return { x: round(rect.x, origin.x, origin.width, width, handle.xSign), y: round(rect.y, origin.y, origin.height, height, handle.ySign), width, height };
}

function rectStops(r: Rect, ori: GuideOrientation, flowFraction = 0.5): AxisStop[] {
  const [p, s, a0, aS] = ori === "vertical" ? [r.x, r.width, r.y, r.height] : [r.y, r.height, r.x, r.width];
  return [
    { value: p, kind: "edge", anchors: [a0, a0 + aS] },
    { value: p + s * flowFraction, kind: "center", anchors: [a0 + aS / 2] },
    { value: p + s, kind: "edge", anchors: [a0, a0 + aS] },
  ];
}

function findSnapDelta(values: readonly number[], targets: readonly AxisStop[], threshold: number) {
  let best = 0, bestDist = threshold + 1e-9;
  for (const v of values) {
    for (const t of targets) {
      const d = t.value - v;
      if (Math.abs(d) <= threshold && Math.abs(d) < bestDist) { bestDist = Math.abs(d); best = d; }
    }
  }
  return best;
}

function buildGuides(ori: GuideOrientation, moving: readonly AxisStop[], targets: readonly AxisStop[]) {
  const raw: AlignmentGuide[] = [];
  for (const m of moving) {
    for (const t of targets) {
      if (Math.abs(m.value - t.value) > 0.05) continue;
      const g = makeGuide(ori, m.kind === "center" && t.kind === "center" ? "center" : "edge", t.value, [...m.anchors, ...t.anchors]);
      if (g) raw.push(g);
    }
  }
  return mergeAlignmentGuides(raw);
}

export function computeDragSnap(
  moving: Rect,
  others: readonly Rect[],
  {
    threshold,
    extraPoints = [],
    lockAxis = null,
    movingFlowT,
    otherFlowTs,
  }: {
    threshold: number;
    extraPoints?: readonly Point[];
    lockAxis?: DragAxisLock;
    movingFlowT?: { x: number; y: number };
    otherFlowTs?: readonly { x: number; y: number }[];
  },
): { x: number; y: number; guides: AlignmentGuide[] } {
  const mxT = movingFlowT?.x ?? 0.5;
  const myT = movingFlowT?.y ?? 0.5;
  const solve = (ori: GuideOrientation, blocked: boolean) => {
    const targets = others.flatMap((r, i) => rectStops(r, ori, ori === "vertical" ? (otherFlowTs?.[i]?.x ?? 0.5) : (otherFlowTs?.[i]?.y ?? 0.5)));
    const extras: AxisStop[] = extraPoints.map((p) => ({
      value: ori === "vertical" ? p.x : p.y,
      kind: "center",
      anchors: [ori === "vertical" ? p.y : p.x],
    }));
    if (blocked) return { delta: 0, targets, extras };
    const stops = rectStops(moving, ori, ori === "vertical" ? mxT : myT);
    const rd = findSnapDelta(stops.map((s) => s.value), targets, threshold);
    const ed = findSnapDelta([stops[1].value], extras, threshold);
    return { delta: ed !== 0 && (rd === 0 || Math.abs(ed) < Math.abs(rd)) ? ed : rd, targets, extras };
  };

  const x = solve("vertical", lockAxis === "y");
  const y = solve("horizontal", lockAxis === "x");
  const snapped: Rect = { x: moving.x + x.delta, y: moving.y + y.delta, width: moving.width, height: moving.height };
  const sx = rectStops(snapped, "vertical", mxT), sy = rectStops(snapped, "horizontal", myT);
  return {
    x: snapped.x,
    y: snapped.y,
    guides: mergeAlignmentGuides([
      ...(lockAxis !== "y" ? [...buildGuides("vertical", sx, x.targets), ...buildGuides("vertical", [sx[1]], x.extras)] : []),
      ...(lockAxis !== "x" ? [...buildGuides("horizontal", sy, y.targets), ...buildGuides("horizontal", [sy[1]], y.extras)] : []),
    ]),
  };
}

export function computeResizeSnap(
  rect: Rect,
  handle: ResizeHandleId,
  others: readonly Rect[],
  { threshold, minWidth, minHeight, mirror = false, keepAspect = false, origin }: {
    threshold: number; minWidth: number; minHeight: number; mirror?: boolean; keepAspect?: boolean; origin?: Rect;
  },
): Rect & { guides: AlignmentGuide[] } {
  const xSign: -1 | 0 | 1 = handle.includes("w") ? -1 : handle.includes("e") ? 1 : 0;
  const ySign: -1 | 0 | 1 = handle.includes("n") ? -1 : handle.includes("s") ? 1 : 0;
  const xTargets = xSign ? others.flatMap((r) => rectStops(r, "vertical")) : [];
  const yTargets = ySign ? others.flatMap((r) => rectStops(r, "horizontal")) : [];
  let out: Rect = rect;

  if (keepAspect) {
    const base = origin && origin.width > 0 && origin.height > 0 ? origin : rect;
    if (base.width > 0 && base.height > 0) {
      const aspect = base.width / base.height, maxS = LIMITS.widgetMaxSize;
      const maxScale = Math.min(maxS / base.width, maxS / base.height);
      const loScale = Math.min(Math.max(minWidth / base.width, minHeight / base.height), maxScale);
      const xCent = mirror || xSign === 0, yCent = mirror || ySign === 0;
      const cx = base.x + base.width / 2, cy = base.y + base.height / 2;
      const xFix = xSign < 0 ? base.x + base.width : base.x, yFix = ySign < 0 ? base.y + base.height : base.y;

      let best: { dist: number; w: number; h: number } | null = null;
      const tryAxis = (sign: -1 | 0 | 1, edge: number, targets: readonly AxisStop[], centered: boolean, c: number, fix: number, isX: boolean) => {
        if (!sign) return;
        const d = findSnapDelta([edge], targets, threshold);
        if (!d) return;
        const t = edge + d;
        const dim = centered ? 2 * (sign < 0 ? c - t : t - c) : sign < 0 ? fix - t : t - fix;
        const w = isX ? dim : dim * aspect, h = isX ? dim / aspect : dim;
        const s = w / base.width;
        if (s < loScale - 1e-6 || s > maxScale + 1e-6 || w < minWidth - 1e-6 || h < minHeight - 1e-6 || w > maxS + 1e-6 || h > maxS + 1e-6) return;
        if (!best || Math.abs(d) < best.dist - 1e-6) best = { dist: Math.abs(d), w, h };
      };
      tryAxis(xSign, xSign < 0 ? rect.x : rect.x + rect.width, xTargets, xCent, cx, xFix, true);
      tryAxis(ySign, ySign < 0 ? rect.y : rect.y + rect.height, yTargets, yCent, cy, yFix, false);
      if (best) {
        const { w, h } = best as { dist: number; w: number; h: number };
        out = { x: xCent ? cx - w / 2 : xSign < 0 ? xFix - w : xFix, y: yCent ? cy - h / 2 : ySign < 0 ? yFix - h : yFix, width: w, height: h };
      }
    }
  } else {
    const snapAxis = (pos: number, size: number, sign: -1 | 0 | 1, targets: readonly AxisStop[], min: number, center: number | null) => {
      if (!sign) return { pos, size };
      const edge = sign < 0 ? pos : pos + size;
      const d = findSnapDelta([edge], targets, threshold);
      if (!d) return { pos, size };
      const ns = center !== null ? 2 * (sign < 0 ? center - (edge + d) : edge + d - center) : sign < 0 ? size - d : size + d;
      if (ns < min || ns > LIMITS.widgetMaxSize) return { pos, size };
      return { pos: center !== null ? center - ns / 2 : sign < 0 ? pos + d : pos, size: ns };
    };
    const rx = snapAxis(rect.x, rect.width, xSign, xTargets, minWidth, mirror ? (origin ? origin.x + origin.width / 2 : rect.x + rect.width / 2) : null);
    const ry = snapAxis(rect.y, rect.height, ySign, yTargets, minHeight, mirror ? (origin ? origin.y + origin.height / 2 : rect.y + rect.height / 2) : null);
    out = { x: rx.pos, y: ry.pos, width: rx.size, height: ry.size };
  }

  return {
    ...out,
    guides: [
      ...(xSign ? buildGuides("vertical", [{ value: xSign < 0 ? out.x : out.x + out.width, kind: "edge", anchors: [out.y, out.y + out.height] }], xTargets) : []),
      ...(ySign ? buildGuides("horizontal", [{ value: ySign < 0 ? out.y : out.y + out.height, kind: "edge", anchors: [out.x, out.x + out.width] }], yTargets) : []),
    ],
  };
}

function widgetFlowT(w: SchematicWidget): { x: number; y: number } {
  return { x: getWidgetDefaultPortT(w, "top"), y: getWidgetDefaultPortT(w, "left") };
}

function partitionRects(widgets: readonly SchematicWidget[], selected: ReadonlySet<string>, measure: (w: SchematicWidget) => Rect, visible?: Rect) {
  const selectedRects: Rect[] = [], otherRects: Rect[] = [], otherFlowTs: { x: number; y: number }[] = [];
  let singleSelected: SchematicWidget | null = null;
  for (const w of widgets) {
    const r = measure(w);
    if (selected.has(w.id)) {
      selectedRects.push(r);
      singleSelected = selectedRects.length === 1 ? w : null;
    } else if (!visible || rectsIntersect(r, visible)) {
      otherRects.push(r);
      otherFlowTs.push(widgetFlowT(w));
    }
  }
  const movingFlowT = singleSelected ? widgetFlowT(singleSelected) : undefined;
  return { selectedRects, otherRects, movingFlowT, otherFlowTs };
}

export function nudgeWidgets(
  widgets: readonly SchematicWidget[],
  selectedIds: ReadonlySet<string>,
  delta: { dx: number; dy: number },
  measure: (w: SchematicWidget) => Rect,
  visibleBounds?: Rect,
  extraPoints?: readonly Point[],
): { widgets: SchematicWidget[]; guides: AlignmentGuide[] } {
  const nextWidgets = widgets.map((w) => (selectedIds.has(w.id) ? { ...w, x: w.x + delta.dx, y: w.y + delta.dy } : w));
  const { selectedRects, otherRects, movingFlowT, otherFlowTs } = partitionRects(nextWidgets, selectedIds, measure, visibleBounds);
  const bounds = unionRects(selectedRects);
  return { widgets: nextWidgets, guides: bounds ? computeDragSnap(bounds, otherRects, { threshold: 0, extraPoints, movingFlowT, otherFlowTs }).guides : [] };
}

export function beginDragSession(
  widgets: readonly SchematicWidget[],
  activeIds: ReadonlySet<string>,
  leadId: string,
  measure: (w: SchematicWidget) => Rect,
  visibleBounds?: Rect,
  extraPoints?: readonly Point[],
): DragSession | null {
  const { selectedRects, otherRects, movingFlowT, otherFlowTs } = partitionRects(widgets, activeIds, measure, visibleBounds);
  const groupBounds = unionRects(selectedRects);
  if (!groupBounds) return null;
  const startPositions = new Map(widgets.filter((w) => activeIds.has(w.id)).map((w) => [w.id, { x: w.x, y: w.y }]));
  return {
    leadId,
    startPositions,
    groupBounds,
    otherRects,
    ...(movingFlowT && (Math.abs(movingFlowT.x - 0.5) > 1e-4 || Math.abs(movingFlowT.y - 0.5) > 1e-4) ? { movingFlowT } : {}),
    ...(otherFlowTs.some((f) => Math.abs(f.x - 0.5) > 1e-4 || Math.abs(f.y - 0.5) > 1e-4) ? { otherFlowTs } : {}),
    ...(extraPoints?.length ? { extraPoints: [...extraPoints] } : {}),
  };
}

export function stepDragSession(
  session: DragSession,
  position: Point,
  scale: number,
  altKey: boolean,
  options?: { lockAxis?: boolean | DragAxisLock },
): { dx: number; dy: number; leadPos: Point; guides: AlignmentGuide[]; axis: DragAxisLock } | null {
  const leadStart = session.startPositions.get(session.leadId);
  if (!leadStart) return null;
  const lockSpec = options?.lockAxis ?? false;
  const rawDx = position.x - leadStart.x, rawDy = position.y - leadStart.y;
  const constrained = constrainDragDelta(rawDx, rawDy, lockSpec);
  let { dx, dy } = constrained;
  let guides: AlignmentGuide[] = [];
  if (!altKey) {
    const snapped = computeDragSnap(
      { ...session.groupBounds, x: session.groupBounds.x + dx, y: session.groupBounds.y + dy },
      session.otherRects,
      {
        threshold: Boolean(lockSpec) && rawDx === 0 && rawDy === 0 ? 0 : SNAP_THRESHOLD_PX / scale,
        extraPoints: session.extraPoints,
        lockAxis: constrained.axis,
        movingFlowT: session.movingFlowT,
        otherFlowTs: session.otherFlowTs,
      },
    );
    dx = snapped.x - session.groupBounds.x;
    dy = snapped.y - session.groupBounds.y;
    guides = snapped.guides;
  }
  return { dx, dy, leadPos: { x: leadStart.x + dx, y: leadStart.y + dy }, guides, axis: constrained.axis };
}

export function commitDragSession(widgets: readonly SchematicWidget[], session: DragSession | null, leadId: string, position: Point) {
  const moved = new Map<string, Point>();
  const leadStart = session?.leadId === leadId ? session.startPositions.get(leadId) : undefined;
  if (session && leadStart) {
    for (const [id, s] of session.startPositions) {
      moved.set(id, { x: Math.round(s.x + position.x - leadStart.x), y: Math.round(s.y + position.y - leadStart.y) });
    }
  } else moved.set(leadId, position);
  return { moved, widgets: widgets.map((w) => (moved.has(w.id) ? { ...w, ...moved.get(w.id)! } : w)) };
}
