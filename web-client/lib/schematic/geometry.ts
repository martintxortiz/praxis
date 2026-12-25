import { hasVisibleAlpha } from "../color.ts";
import {
  RESIZE_HANDLES,
  SCHEMATIC_STYLE,
  getConnectionStrokeWidth,
  getWidgetBorderWidth,
  type GuideOrientation,
  type Point,
  type Rect,
  type ResizeHandleSpec,
  type SchematicConnection,
  type SchematicWidget,
  type Viewport,
} from "./types.ts";

const MIN_SCALE = 0.05;
const MAX_SCALE = 5;

export const isNonEmptyRect = (r: Rect) => r.width > 0.5 && r.height > 0.5;

export function sameRectApprox(a: Rect, b: Rect): boolean {
  return (
    Math.abs(a.x - b.x) < 0.25 &&
    Math.abs(a.y - b.y) < 0.25 &&
    Math.abs(a.width - b.width) < 0.25 &&
    Math.abs(a.height - b.height) < 0.25
  );
}

export function pointStrictlyInsideRect(p: Point, r: Rect, margin = 0.75): boolean {
  return (
    r.width > margin * 2 &&
    r.height > margin * 2 &&
    p.x > r.x + margin &&
    p.x < r.x + r.width - margin &&
    p.y > r.y + margin &&
    p.y < r.y + r.height - margin
  );
}

export function rectsIntersect(a: Rect, b: Rect): boolean {
  return (
    a.x <= b.x + b.width &&
    a.x + a.width >= b.x &&
    a.y <= b.y + b.height &&
    a.y + a.height >= b.y
  );
}

export function normalizeRect(start: Point, end: Point): Rect {
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
  };
}

export function unionRects(rects: readonly Rect[]): Rect | null {
  if (rects.length === 0) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const r of rects) {
    if (r.x < minX) minX = r.x;
    if (r.y < minY) minY = r.y;
    if (r.x + r.width > maxX) maxX = r.x + r.width;
    if (r.y + r.height > maxY) maxY = r.y + r.height;
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function dedupeSorted(
  values: readonly number[],
  epsilon: number,
  preserve?: readonly number[],
): number[] {
  const out: number[] = [];
  for (const v of [...values].sort((a, b) => a - b)) {
    if (!Number.isFinite(v)) continue;
    if (out.length === 0 || Math.abs(v - out[out.length - 1]) > epsilon) {
      out.push(v);
    } else if (preserve?.some((p) => Math.abs(p - v) < 1e-6)) {
      out[out.length - 1] = v;
    }
  }
  return out;
}

// Viewport transforms

export function screenToWorld(
  vp: Viewport,
  origin: { left: number; top: number },
  clientX: number,
  clientY: number,
): Point {
  return {
    x: (clientX - origin.left - vp.x) / vp.scale,
    y: (clientY - origin.top - vp.y) / vp.scale,
  };
}

export function viewportWorldBounds(vp: Viewport, width: number, height: number): Rect {
  return { x: -vp.x / vp.scale, y: -vp.y / vp.scale, width: width / vp.scale, height: height / vp.scale };
}

function zoomAround(vp: Viewport, targetScale: number, anchor: Point): Viewport | null {
  const nextScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, targetScale));
  if (Math.abs(nextScale - vp.scale) < 1e-6) return null;
  return {
    x: anchor.x - ((anchor.x - vp.x) / vp.scale) * nextScale,
    y: anchor.y - ((anchor.y - vp.y) / vp.scale) * nextScale,
    scale: nextScale,
  };
}

export function wheelToViewport(
  vp: Viewport,
  wheel: { deltaX: number; deltaY: number; deltaMode: number; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean },
  pointer: Point | null,
): Viewport | null {
  const scaleDelta = (raw: number) => (wheel.deltaMode === 1 ? raw * 32 : wheel.deltaMode === 2 ? raw * 400 : raw);
  if (wheel.shiftKey || wheel.ctrlKey || wheel.metaKey) {
    const delta = scaleDelta(Math.abs(wheel.deltaY) >= Math.abs(wheel.deltaX) ? wheel.deltaY : wheel.deltaX);
    if (delta === 0) return null;
    return {
      x: wheel.shiftKey ? vp.x : vp.x - delta,
      y: wheel.shiftKey ? vp.y - delta : vp.y,
      scale: vp.scale,
    };
  }
  if (!pointer) return null;
  const clamped = Math.max(-300, Math.min(300, scaleDelta(wheel.deltaY)));
  return zoomAround(vp, vp.scale * Math.exp(-clamped * 0.0009), pointer);
}

export function zoomViewportAt(vp: Viewport, factor: number, anchor: Point): Viewport | null {
  return Number.isFinite(factor) && factor > 0 ? zoomAround(vp, vp.scale * factor, anchor) : null;
}

export function resetViewportZoom(vp: Viewport, size: { width: number; height: number }): Viewport {
  const cx = size.width / 2;
  const cy = size.height / 2;
  return {
    x: Math.round(cx - (cx - vp.x) / vp.scale),
    y: Math.round(cy - (cy - vp.y) / vp.scale),
    scale: 1,
  };
}

export function fitBoundsInViewport(
  bounds: Rect | null,
  size: { width: number; height: number },
  { padding = 48, maxScale = 1.5 }: { padding?: number; maxScale?: number } = {},
): Viewport | null {
  if (size.width <= 0 || size.height <= 0) return null;
  if (!bounds) return { x: Math.round(size.width / 2), y: Math.round(size.height / 2), scale: 1 };
  const availW = Math.max(1, size.width - padding * 2);
  const availH = Math.max(1, size.height - padding * 2);
  const cap = Math.min(MAX_SCALE, Math.max(MIN_SCALE, maxScale));
  const scale = Math.max(
    MIN_SCALE,
    Math.min(cap, availW / Math.max(1, bounds.width), availH / Math.max(1, bounds.height)),
  );
  return {
    x: Math.round(size.width / 2 - (bounds.x + bounds.width / 2) * scale),
    y: Math.round(size.height / 2 - (bounds.y + bounds.height / 2) * scale),
    scale,
  };
}

// Hit testing

export function isHollowBoxInteriorHit(
  widget: SchematicWidget,
  world: Point,
  rect: Rect,
  borderTolerance: number,
): boolean {
  if (widget.kind !== "asset" || widget.asset !== "box" || hasVisibleAlpha(widget.fillColor)) return false;
  const tol = Math.max(borderTolerance, getWidgetBorderWidth(widget));
  return !(
    world.x - rect.x <= tol ||
    rect.x + rect.width - world.x <= tol ||
    world.y - rect.y <= tol ||
    rect.y + rect.height - world.y <= tol
  );
}

export function hitTestWidget(
  widgets: readonly SchematicWidget[],
  world: Point,
  measure: (w: SchematicWidget) => Rect,
  borderTolerance: number = SCHEMATIC_STYLE.borderHitTolerance,
): SchematicWidget | null {
  let hollowFallback: SchematicWidget | null = null;
  for (let i = widgets.length - 1; i >= 0; i--) {
    const w = widgets[i];
    const r = measure(w);
    if (world.x < r.x || world.x > r.x + r.width || world.y < r.y || world.y > r.y + r.height) continue;
    if (!isHollowBoxInteriorHit(w, world, r, borderTolerance)) return w;
    hollowFallback ??= w;
  }
  return hollowFallback;
}

export function hitTestResizeHandle(rect: Rect, world: Point, scale: number): ResizeHandleSpec | null {
  const s = SCHEMATIC_STYLE;
  const lx = world.x - rect.x;
  const ly = world.y - rect.y;
  const cornerHalf = (s.resizeHandleSize + s.resizeHandleHitStroke) / (2 * scale);
  const edgeHalf = s.resizeEdgeHitThickness / (2 * scale);

  // Reverse order so corners (last in RESIZE_HANDLES) win over edges at intersections.
  for (let i = RESIZE_HANDLES.length - 1; i >= 0; i--) {
    const h = RESIZE_HANDLES[i];
    if (h.xSign !== 0 && h.ySign !== 0) {
      const cx = h.xSign < 0 ? 0 : rect.width;
      const cy = h.ySign < 0 ? 0 : rect.height;
      if (Math.abs(lx - cx) <= cornerHalf && Math.abs(ly - cy) <= cornerHalf) return h;
    } else if (h.xSign === 0) {
      const ey = h.ySign < 0 ? 0 : rect.height;
      if (lx >= 0 && lx <= rect.width && Math.abs(ly - ey) <= edgeHalf) return h;
    } else {
      const ex = h.xSign < 0 ? 0 : rect.width;
      if (ly >= 0 && ly <= rect.height && Math.abs(lx - ex) <= edgeHalf) return h;
    }
  }
  return null;
}

// Segment & polyline geometry

export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 <= 1e-9) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}

export function segmentIntersectsRect(a: Point, b: Point, rect: Rect): boolean {
  let t0 = 0, t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const checks: readonly [number, number][] = [
    [-dx, a.x - rect.x],
    [dx, rect.x + rect.width - a.x],
    [-dy, a.y - rect.y],
    [dy, rect.y + rect.height - a.y],
  ];
  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-9) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
  }
  return t0 <= t1;
}

export function axisSegmentIntersectsRectInterior(a: Point, b: Point, rect: Rect, shrink = 0.5): boolean {
  if (!isNonEmptyRect(rect)) return false;
  const rx0 = rect.x + shrink;
  const ry0 = rect.y + shrink;
  const rx1 = rect.x + rect.width - shrink;
  const ry1 = rect.y + rect.height - shrink;
  if (rx0 >= rx1 || ry0 >= ry1) return false;

  if (Math.abs(a.x - b.x) <= 0.75) {
    const x = (a.x + b.x) / 2;
    return x > rx0 && x < rx1 && Math.max(a.y, b.y) > ry0 && Math.min(a.y, b.y) < ry1;
  }
  if (Math.abs(a.y - b.y) <= 0.75) {
    const y = (a.y + b.y) / 2;
    return y > ry0 && y < ry1 && Math.max(a.x, b.x) > rx0 && Math.min(a.x, b.x) < rx1;
  }
  return segmentIntersectsRect(a, b, { x: rx0, y: ry0, width: rx1 - rx0, height: ry1 - ry0 });
}

export function polylineHitsRects(points: readonly Point[], rects: readonly Rect[], shrink = 0.5): boolean {
  for (let i = 0; i < points.length - 1; i++) {
    for (let j = 0; j < rects.length; j++) {
      if (axisSegmentIntersectsRectInterior(points[i], points[i + 1], rects[j], shrink)) return true;
    }
  }
  return false;
}

export function polylineIntersectsRect(points: readonly Point[], rect: Rect): boolean {
  if (points.length === 0) return false;
  if (points.length === 1) {
    const p = points[0];
    return p.x >= rect.x && p.x <= rect.x + rect.width && p.y >= rect.y && p.y <= rect.y + rect.height;
  }
  for (let i = 0; i < points.length - 1; i++) {
    if (segmentIntersectsRect(points[i], points[i + 1], rect)) return true;
  }
  return false;
}

export function samplePolylineAtT(
  points: readonly Point[],
  t: number,
): { point: Point; orientation: GuideOrientation } | null {
  if (points.length < 2) return null;
  let total = 0;
  for (let i = 0; i < points.length - 1; i++) {
    total += Math.hypot(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y);
  }
  if (total <= 1e-6) return { point: { ...points[0] }, orientation: "horizontal" };
  const target = Math.max(0, Math.min(1, t)) * total;
  let acc = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len <= 1e-6) continue;
    if (acc + len >= target || i === points.length - 2) {
      const frac = Math.max(0, Math.min(1, (target - acc) / len));
      return {
        point: { x: a.x + dx * frac, y: a.y + dy * frac },
        orientation: Math.abs(dx) >= Math.abs(dy) ? "horizontal" : "vertical",
      };
    }
    acc += len;
  }
  const lastA = points[points.length - 2];
  const lastB = points[points.length - 1];
  return {
    point: { ...lastB },
    orientation: Math.abs(lastB.x - lastA.x) >= Math.abs(lastB.y - lastA.y) ? "horizontal" : "vertical",
  };
}

export function polylineMidpoint(points: readonly Point[]): Point | null {
  if (points.length === 0) return null;
  if (points.length === 1) return points[0];
  return samplePolylineAtT(points, 0.5)?.point ?? points[points.length - 1];
}

export function projectPointToPolylineT(
  points: readonly Point[],
  target: Point,
  options?: { margin?: number },
): number {
  if (points.length < 2) return 0.5;
  let total = 0;
  for (let i = 0; i < points.length - 1; i++) {
    total += Math.hypot(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y);
  }
  if (total <= 1e-6) return 0.5;

  let acc = 0;
  let bestDist = Infinity;
  let bestArc = total / 2;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len <= 1e-6) continue;
    const frac = Math.max(0, Math.min(1, ((target.x - a.x) * dx + (target.y - a.y) * dy) / (len * len)));
    const dist = Math.hypot(target.x - (a.x + dx * frac), target.y - (a.y + dy * frac));
    if (dist < bestDist) {
      bestDist = dist;
      bestArc = acc + len * frac;
    }
    acc += len;
  }
  const margin = options?.margin ? Math.min(total * 0.08, Math.max(0, options.margin)) : 0;
  const clampedArc = margin > 0 ? Math.max(margin, Math.min(total - margin, bestArc)) : bestArc;
  return Math.max(0.001, Math.min(0.999, Math.round((clampedArc / total) * 1_000_000) / 1_000_000));
}

export function hitTestConnection(
  connections: readonly SchematicConnection[],
  world: Point,
  getPoints: (c: SchematicConnection) => readonly Point[],
  baseToleranceWorld: number,
): SchematicConnection | null {
  for (let i = connections.length - 1; i >= 0; i--) {
    const conn = connections[i];
    const pts = getPoints(conn);
    if (pts.length < 2) continue;
    const tol = baseToleranceWorld + getConnectionStrokeWidth(conn) / 2;
    for (let j = 0; j < pts.length - 1; j++) {
      if (distanceToSegment(world, pts[j], pts[j + 1]) <= tol) return conn;
    }
  }
  return null;
}

export function selectInMarquee(
  widgets: readonly SchematicWidget[],
  baseSelection: ReadonlySet<string>,
  box: Rect,
  measure: (w: SchematicWidget) => Rect,
): Set<string> {
  const next = new Set(baseSelection);
  for (const w of widgets) if (rectsIntersect(box, measure(w))) next.add(w.id);
  return next;
}

export function selectConnectionsInMarquee(
  connections: readonly SchematicConnection[],
  baseSelection: ReadonlySet<string>,
  box: Rect,
  getPoints: (c: SchematicConnection) => readonly Point[],
): Set<string> {
  const next = new Set(baseSelection);
  for (const conn of connections) if (polylineIntersectsRect(getPoints(conn), box)) next.add(conn.id);
  return next;
}
