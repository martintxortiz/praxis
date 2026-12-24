import type { DraggedChannel } from "./channel-dnd";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface Viewport {
  x: number;
  y: number;
  scale: number;
}

export type GuideOrientation = "vertical" | "horizontal";
export type GuideKind = "edge" | "center";
export type ResizeHandleId = "nw" | "ne" | "sw" | "se" | "n" | "s" | "w" | "e";

export interface AlignmentGuide {
  orientation: GuideOrientation;
  kind: GuideKind;
  position: number;
  start: number;
  end: number;
  anchors: number[];
}

export interface SchematicWidget {
  id: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  channel: string;
  title?: string;
  unit?: string;
  precision?: number;
}

export interface ResizeHandleSpec {
  id: ResizeHandleId;
  xSign: -1 | 0 | 1;
  ySign: -1 | 0 | 1;
  cursor: "nwse-resize" | "nesw-resize" | "ns-resize" | "ew-resize";
}

export interface DragSession {
  leadId: string;
  startPositions: Map<string, Point>;
  groupBounds: Rect;
  otherRects: Rect[];
}

interface AxisStop {
  value: number;
  kind: GuideKind;
  anchors: readonly number[];
}

export const SCHEMATIC_STYLE = {
  background: "#1e1e1e",
  accent: "#325dcd",
  titleFill: "#a3a3a3",
  textFill: "#f5f5f5",
  unitFill: "#858585",
  fontFamily: '"IBM Plex Mono", monospace',
  cornerRadius: 2,
  paddingX: 12,
  paddingY: 9,
  titleFontSize: 12,
  titleHeight: 14,
  contentGap: 6,
  textFontSize: 18,
  textHeight: 18,
  unitFontSize: 12,
  unitHeight: 14,
  unitGap: 6,
  minWidth: 104,
  resizeHandleSize: 7,
  resizeHandleHitStroke: 10,
  resizeEdgeHitThickness: 8,
} as const;

export const WIDGET_MIN_HEIGHT =
  SCHEMATIC_STYLE.paddingY * 2 +
  SCHEMATIC_STYLE.titleHeight +
  SCHEMATIC_STYLE.contentGap +
  SCHEMATIC_STYLE.textHeight;

export const RESIZE_HANDLES: readonly ResizeHandleSpec[] = [
  { id: "n", xSign: 0, ySign: -1, cursor: "ns-resize" },
  { id: "s", xSign: 0, ySign: 1, cursor: "ns-resize" },
  { id: "w", xSign: -1, ySign: 0, cursor: "ew-resize" },
  { id: "e", xSign: 1, ySign: 0, cursor: "ew-resize" },
  { id: "nw", xSign: -1, ySign: -1, cursor: "nwse-resize" },
  { id: "ne", xSign: 1, ySign: -1, cursor: "nesw-resize" },
  { id: "sw", xSign: -1, ySign: 1, cursor: "nesw-resize" },
  { id: "se", xSign: 1, ySign: 1, cursor: "nwse-resize" },
];

export const ARROW_NUDGE_STEP = 1;
export const ARROW_NUDGE_SHIFT_STEP = 10;
export const SNAP_THRESHOLD_PX = 4;
export const GUIDE_ANCHOR_RADIUS_PX = 2.25;
export const ARROW_GUIDE_HIDE_MS = 900;

const MIN_SCALE = 0.2;
const MAX_SCALE = 5;
const DROPPED_WIDGET_GAP = 10;
const MATCH_EPSILON = 0.05;
const ANCHOR_DEDUPE_EPSILON = 0.1;

// ---------------------------------------------------------------------------
// Text measurement & widget card layout
// ---------------------------------------------------------------------------

let measureContext: CanvasRenderingContext2D | null = null;

function getMeasureContext(): CanvasRenderingContext2D | null {
  if (typeof document === "undefined") return null;
  measureContext ??= document.createElement("canvas").getContext("2d");
  return measureContext;
}

function measureMonoWidth(text: string, fontSize: number): number {
  if (!text) return 0;
  const ctx = getMeasureContext();
  if (!ctx) return text.length * fontSize * 0.6;
  ctx.font = `${fontSize}px ${SCHEMATIC_STYLE.fontFamily}`;
  return ctx.measureText(text).width;
}

/** Matches Konva's alphabetic baseline offset so value and unit share a baseline. */
function measureBaselineOffset(fontSize: number): number {
  const ctx = getMeasureContext();
  if (!ctx) return fontSize * 0.78;
  ctx.font = `${fontSize}px ${SCHEMATIC_STYLE.fontFamily}`;
  const m = ctx.measureText("M");
  const ascent = m.fontBoundingBoxAscent ?? m.actualBoundingBoxAscent;
  const descent = m.fontBoundingBoxDescent ?? m.actualBoundingBoxDescent;
  return (ascent - descent) / 2 + fontSize / 2;
}

export function measureWidgetSize({
  title,
  text = "",
  unit = "",
  width,
  height,
}: {
  title: string;
  text?: string;
  unit?: string;
  width?: number;
  height?: number;
}): { width: number; height: number } {
  const s = SCHEMATIC_STYLE;
  const titleW = measureMonoWidth(title, s.titleFontSize);
  const textW = measureMonoWidth(text, s.textFontSize);
  const unitW = unit ? measureMonoWidth(unit, s.unitFontSize) : 0;
  const contentW = Math.ceil(Math.max(titleW, unit ? textW + s.unitGap + unitW : textW)) + 2;
  return {
    width: width ?? Math.max(s.minWidth, contentW + s.paddingX * 2),
    height: height ?? WIDGET_MIN_HEIGHT,
  };
}

export function measureWidgetRect(widget: SchematicWidget, text = ""): Rect {
  const size = measureWidgetSize({
    title: widget.title ?? widget.channel,
    text,
    unit: widget.unit,
    width: widget.width,
    height: widget.height,
  });
  return { x: widget.x, y: widget.y, ...size };
}

export function layoutWidgetCard(widget: SchematicWidget, valueText: string) {
  const s = SCHEMATIC_STYLE;
  const title = widget.title ?? widget.channel;
  const unitText = widget.unit ?? "";
  const { width, height } = measureWidgetSize({
    title,
    text: valueText,
    unit: unitText,
    width: widget.width,
    height: widget.height,
  });
  const innerW = Math.max(0, width - s.paddingX * 2);
  const contentY = s.paddingY + s.titleHeight + s.contentGap;
  const textW = Math.ceil(measureMonoWidth(valueText, s.textFontSize));
  const unitW = unitText ? Math.ceil(measureMonoWidth(unitText, s.unitFontSize)) + 2 : 0;
  const maxTextW = unitText ? Math.max(0, innerW - unitW - s.unitGap) : innerW;
  const unitX = s.paddingX + Math.min(textW, maxTextW) + s.unitGap;
  const unitY =
    contentY + (measureBaselineOffset(s.textFontSize) - measureBaselineOffset(s.unitFontSize));

  return { title, unitText, width, height, innerW, contentY, maxTextW, unitW, unitX, unitY };
}

export function computeHandleRect(
  handle: ResizeHandleSpec,
  boxWidth: number,
  boxHeight: number,
  stageScale: number,
) {
  const s = SCHEMATIC_STYLE;
  const isCorner = handle.xSign !== 0 && handle.ySign !== 0;
  const horiz = handle.xSign === 0;
  const size = s.resizeHandleSize / stageScale;
  const edge = s.resizeEdgeHitThickness / stageScale;

  return {
    isCorner,
    x: isCorner ? (handle.xSign < 0 ? 0 : boxWidth) : horiz ? 0 : handle.xSign < 0 ? -edge / 2 : boxWidth - edge / 2,
    y: isCorner ? (handle.ySign < 0 ? 0 : boxHeight) : horiz ? (handle.ySign < 0 ? -edge / 2 : boxHeight - edge / 2) : 0,
    width: isCorner ? size : horiz ? boxWidth : edge,
    height: isCorner ? size : horiz ? edge : boxHeight,
    offset: isCorner ? size / 2 : 0,
    hitStrokeWidth: isCorner ? s.resizeHandleHitStroke / stageScale : 0,
  };
}

export function resizeRectFromDrag(
  origin: Rect,
  handle: ResizeHandleSpec,
  dx: number,
  dy: number,
): Rect {
  const resizeAxis = (pos: number, size: number, sign: -1 | 0 | 1, delta: number, min: number) => {
    if (sign === 0) return { pos, size };
    const nextSize = Math.max(min, Math.round(size + sign * delta));
    return { pos: sign < 0 ? pos + size - nextSize : pos, size: nextSize };
  };
  const rx = resizeAxis(origin.x, origin.width, handle.xSign, dx, SCHEMATIC_STYLE.minWidth);
  const ry = resizeAxis(origin.y, origin.height, handle.ySign, dy, WIDGET_MIN_HEIGHT);
  return { x: rx.pos, y: ry.pos, width: rx.size, height: ry.size };
}

// ---------------------------------------------------------------------------
// Alignment snapping & geometry
// ---------------------------------------------------------------------------

function rectStops(rect: Rect, orientation: GuideOrientation): AxisStop[] {
  const [pos, size, perpStart, perpSize] =
    orientation === "vertical"
      ? [rect.x, rect.width, rect.y, rect.height]
      : [rect.y, rect.height, rect.x, rect.width];
  const perpEnd = perpStart + perpSize;
  return [
    { value: pos, kind: "edge", anchors: [perpStart, perpEnd] },
    { value: pos + size / 2, kind: "center", anchors: [perpStart + perpSize / 2] },
    { value: pos + size, kind: "edge", anchors: [perpStart, perpEnd] },
  ];
}

function findSnapDelta(values: readonly number[], targets: readonly AxisStop[], threshold: number) {
  let bestDelta = 0;
  let bestDist = threshold + 1e-9;
  for (const value of values) {
    for (const target of targets) {
      const delta = target.value - value;
      const dist = Math.abs(delta);
      if (dist <= threshold && dist < bestDist) {
        bestDist = dist;
        bestDelta = delta;
      }
    }
  }
  return bestDelta;
}

function buildGuides(
  orientation: GuideOrientation,
  movingStops: readonly AxisStop[],
  targets: readonly AxisStop[],
): AlignmentGuide[] {
  const grouped = new Map<number, { position: number; kind: GuideKind; anchors: number[] }>();

  for (const stop of movingStops) {
    for (const target of targets) {
      if (Math.abs(stop.value - target.value) > MATCH_EPSILON) continue;
      const key = Math.round(target.value * 100);
      const kind: GuideKind =
        stop.kind === "center" && target.kind === "center" ? "center" : "edge";
      const entry = grouped.get(key);
      if (!entry) {
        grouped.set(key, { position: target.value, kind, anchors: [...stop.anchors, ...target.anchors] });
      } else {
        if (kind === "edge") entry.kind = "edge";
        entry.anchors.push(...stop.anchors, ...target.anchors);
      }
    }
  }

  return [...grouped.values()].flatMap((item) => {
    const anchors: number[] = [];
    for (const v of [...item.anchors].sort((a, b) => a - b)) {
      if (anchors.length === 0 || Math.abs(v - anchors[anchors.length - 1]) > ANCHOR_DEDUPE_EPSILON) {
        anchors.push(v);
      }
    }
    return anchors.length > 0
      ? [{ orientation, kind: item.kind, position: item.position, start: anchors[0], end: anchors[anchors.length - 1], anchors }]
      : [];
  });
}

export function computeDragSnap(
  moving: Rect,
  others: readonly Rect[],
  { threshold }: { threshold: number },
): { x: number; y: number; guides: AlignmentGuide[] } {
  const xTargets = others.flatMap((r) => rectStops(r, "vertical"));
  const yTargets = others.flatMap((r) => rectStops(r, "horizontal"));
  const x = moving.x + findSnapDelta(rectStops(moving, "vertical").map((s) => s.value), xTargets, threshold);
  const y = moving.y + findSnapDelta(rectStops(moving, "horizontal").map((s) => s.value), yTargets, threshold);
  const snapped: Rect = { x, y, width: moving.width, height: moving.height };

  return {
    x,
    y,
    guides: [
      ...buildGuides("vertical", rectStops(snapped, "vertical"), xTargets),
      ...buildGuides("horizontal", rectStops(snapped, "horizontal"), yTargets),
    ],
  };
}

function snapResizeAxis(
  pos: number,
  size: number,
  sign: -1 | 0 | 1,
  targets: readonly AxisStop[],
  threshold: number,
  minSize: number,
) {
  if (sign === 0) return { pos, size };
  const delta = findSnapDelta([sign < 0 ? pos : pos + size], targets, threshold);
  if (delta === 0) return { pos, size };
  const nextSize = sign < 0 ? size - delta : size + delta;
  return nextSize >= minSize ? { pos: sign < 0 ? pos + delta : pos, size: nextSize } : { pos, size };
}

export function computeResizeSnap(
  rect: Rect,
  handle: ResizeHandleId,
  others: readonly Rect[],
  { threshold, minWidth, minHeight }: { threshold: number; minWidth: number; minHeight: number },
): Rect & { guides: AlignmentGuide[] } {
  const xSign: -1 | 0 | 1 = handle.includes("w") ? -1 : handle.includes("e") ? 1 : 0;
  const ySign: -1 | 0 | 1 = handle.includes("n") ? -1 : handle.includes("s") ? 1 : 0;

  const xTargets = xSign !== 0 ? others.flatMap((r) => rectStops(r, "vertical")) : [];
  const yTargets = ySign !== 0 ? others.flatMap((r) => rectStops(r, "horizontal")) : [];
  const rx = snapResizeAxis(rect.x, rect.width, xSign, xTargets, threshold, minWidth);
  const ry = snapResizeAxis(rect.y, rect.height, ySign, yTargets, threshold, minHeight);

  return {
    x: rx.pos,
    y: ry.pos,
    width: rx.size,
    height: ry.size,
    guides: [
      ...(xSign !== 0
        ? buildGuides("vertical", [{ value: xSign < 0 ? rx.pos : rx.pos + rx.size, kind: "edge", anchors: [ry.pos, ry.pos + ry.size] }], xTargets)
        : []),
      ...(ySign !== 0
        ? buildGuides("horizontal", [{ value: ySign < 0 ? ry.pos : ry.pos + ry.size, kind: "edge", anchors: [rx.pos, rx.pos + rx.size] }], yTargets)
        : []),
    ],
  };
}

export function sameGuides(a: readonly AlignmentGuide[], b: readonly AlignmentGuide[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (ga, i) =>
        ga.orientation === b[i].orientation &&
        ga.kind === b[i].kind &&
        Math.abs(ga.position - b[i].position) <= 0.01 &&
        Math.abs(ga.start - b[i].start) <= 0.5 &&
        Math.abs(ga.end - b[i].end) <= 0.5 &&
        ga.anchors.length === b[i].anchors.length &&
        ga.anchors.every((anchor, j) => Math.abs(anchor - b[i].anchors[j]) <= 0.5),
    )
  );
}

export function rectsIntersect(a: Rect, b: Rect): boolean {
  return a.x <= b.x + b.width && a.x + a.width >= b.x && a.y <= b.y + b.height && a.y + a.height >= b.y;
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
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.width);
    maxY = Math.max(maxY, r.y + r.height);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function nudgeDeltaFromKey(key: string, shiftKey: boolean): { dx: number; dy: number } | null {
  const step = shiftKey ? ARROW_NUDGE_SHIFT_STEP : ARROW_NUDGE_STEP;
  if (key === "ArrowLeft") return { dx: -step, dy: 0 };
  if (key === "ArrowRight") return { dx: step, dy: 0 };
  if (key === "ArrowUp") return { dx: 0, dy: -step };
  if (key === "ArrowDown") return { dx: 0, dy: step };
  return null;
}

/** Moves selected items to the end (topmost Konva z-order), preserving relative order. */
export function bringIdsToFront<T extends { id: string }>(
  items: readonly T[],
  ids: ReadonlySet<string>,
): T[] {
  if (ids.size === 0 || items.length <= 1) return items as T[];
  let seenSelected = false;
  let needsReorder = false;
  for (const item of items) {
    if (ids.has(item.id)) seenSelected = true;
    else if (seenSelected) {
      needsReorder = true;
      break;
    }
  }
  if (!needsReorder) return items as T[];
  return [...items.filter((i) => !ids.has(i.id)), ...items.filter((i) => ids.has(i.id))];
}

// ---------------------------------------------------------------------------
// Viewport, widget factories, and pure canvas interaction transitions
// ---------------------------------------------------------------------------

export function screenToWorld(viewport: Viewport, origin: { left: number; top: number }, clientX: number, clientY: number): Point {
  return {
    x: (clientX - origin.left - viewport.x) / viewport.scale,
    y: (clientY - origin.top - viewport.y) / viewport.scale,
  };
}

export function wheelToViewport(
  viewport: Viewport,
  wheel: { deltaX: number; deltaY: number; deltaMode: number; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean },
  pointer: Point | null,
): Viewport | null {
  const scaleDelta = (raw: number) =>
    wheel.deltaMode === 1 ? raw * 32 : wheel.deltaMode === 2 ? raw * 400 : raw;

  if (wheel.shiftKey || wheel.ctrlKey || wheel.metaKey) {
    const delta = scaleDelta(Math.abs(wheel.deltaY) >= Math.abs(wheel.deltaX) ? wheel.deltaY : wheel.deltaX);
    if (delta === 0) return null;
    return {
      x: wheel.shiftKey ? viewport.x : viewport.x - delta,
      y: wheel.shiftKey ? viewport.y - delta : viewport.y,
      scale: viewport.scale,
    };
  }

  if (!pointer) return null;
  const clamped = Math.max(-300, Math.min(300, scaleDelta(wheel.deltaY)));
  const nextScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, viewport.scale * Math.exp(-clamped * 0.0015)));
  if (nextScale === viewport.scale) return null;

  return {
    x: pointer.x - ((pointer.x - viewport.x) / viewport.scale) * nextScale,
    y: pointer.y - ((pointer.y - viewport.y) / viewport.scale) * nextScale,
    scale: nextScale,
  };
}

export function createInitialWidgets(): SchematicWidget[] {
  const size = measureWidgetSize({ title: "turbine", text: "15.2", unit: "°C" });
  return [
    {
      id: "test-turbine",
      channel: "turbine",
      title: "turbine",
      unit: "°C",
      precision: 1,
      x: Math.round(-size.width / 2),
      y: Math.round(-size.height / 2),
    },
  ];
}

export function createWidgetsFromChannels(
  channels: readonly DraggedChannel[],
  world: Point,
  makeId: (channel: string) => string = (ch) => `widget-${ch}-${crypto.randomUUID()}`,
): SchematicWidget[] {
  let nextY = world.y;
  return channels.map((channel, index) => {
    const measured = measureWidgetSize({ title: channel.name, text: "00.0" });
    const x = Math.round(world.x - measured.width / 2);
    const y = index === 0 ? Math.round(nextY - measured.height / 2) : Math.round(nextY);
    nextY = y + measured.height + DROPPED_WIDGET_GAP;
    return { id: makeId(channel.key), channel: channel.key, title: channel.name, precision: 1, x, y };
  });
}

function partitionRects(
  widgets: readonly SchematicWidget[],
  selected: ReadonlySet<string>,
  measure: (w: SchematicWidget) => Rect,
) {
  const selectedRects: Rect[] = [];
  const otherRects: Rect[] = [];
  for (const w of widgets) (selected.has(w.id) ? selectedRects : otherRects).push(measure(w));
  return { selectedRects, otherRects };
}

export function selectInMarquee(
  widgets: readonly SchematicWidget[],
  baseSelection: ReadonlySet<string>,
  box: Rect,
  measure: (w: SchematicWidget) => Rect,
): Set<string> {
  const next = new Set(baseSelection);
  for (const w of widgets) {
    if (rectsIntersect(box, measure(w))) next.add(w.id);
  }
  return next;
}

export function nudgeWidgets(
  widgets: readonly SchematicWidget[],
  selectedIds: ReadonlySet<string>,
  delta: { dx: number; dy: number },
  measure: (w: SchematicWidget) => Rect,
): { widgets: SchematicWidget[]; guides: AlignmentGuide[] } {
  const nextWidgets = widgets.map((w) =>
    selectedIds.has(w.id) ? { ...w, x: w.x + delta.dx, y: w.y + delta.dy } : w,
  );
  const { selectedRects, otherRects } = partitionRects(nextWidgets, selectedIds, measure);
  const bounds = unionRects(selectedRects);
  const guides = bounds ? computeDragSnap(bounds, otherRects, { threshold: 0 }).guides : [];
  return { widgets: nextWidgets, guides };
}

export function beginDragSession(
  widgets: readonly SchematicWidget[],
  activeIds: ReadonlySet<string>,
  leadId: string,
  measure: (w: SchematicWidget) => Rect,
): DragSession | null {
  const { selectedRects, otherRects } = partitionRects(widgets, activeIds, measure);
  const groupBounds = unionRects(selectedRects);
  if (!groupBounds) return null;
  const startPositions = new Map(
    widgets.filter((w) => activeIds.has(w.id)).map((w) => [w.id, { x: w.x, y: w.y }]),
  );
  return { leadId, startPositions, groupBounds, otherRects };
}

export function stepDragSession(
  session: DragSession,
  position: Point,
  scale: number,
  altKey: boolean,
): { dx: number; dy: number; leadPos: Point; guides: AlignmentGuide[] } | null {
  const leadStart = session.startPositions.get(session.leadId);
  if (!leadStart) return null;

  let dx = position.x - leadStart.x;
  let dy = position.y - leadStart.y;
  let guides: AlignmentGuide[] = [];

  if (!altKey) {
    const snapped = computeDragSnap(
      { ...session.groupBounds, x: session.groupBounds.x + dx, y: session.groupBounds.y + dy },
      session.otherRects,
      { threshold: SNAP_THRESHOLD_PX / scale },
    );
    dx = snapped.x - session.groupBounds.x;
    dy = snapped.y - session.groupBounds.y;
    guides = snapped.guides;
  }

  return { dx, dy, leadPos: { x: leadStart.x + dx, y: leadStart.y + dy }, guides };
}

export function commitDragSession(
  widgets: readonly SchematicWidget[],
  session: DragSession | null,
  leadId: string,
  position: Point,
): { widgets: SchematicWidget[]; moved: Map<string, Point> } {
  const moved = new Map<string, Point>();
  const leadStart = session?.leadId === leadId ? session.startPositions.get(leadId) : undefined;
  if (session && leadStart) {
    const dx = position.x - leadStart.x;
    const dy = position.y - leadStart.y;
    for (const [id, startPos] of session.startPositions) {
      moved.set(id, { x: Math.round(startPos.x + dx), y: Math.round(startPos.y + dy) });
    }
  } else {
    moved.set(leadId, position);
  }
  return {
    moved,
    widgets: widgets.map((w) => (moved.has(w.id) ? { ...w, ...moved.get(w.id)! } : w)),
  };
}

export function resizeWidgetInList(
  widgets: readonly SchematicWidget[],
  id: string,
  rect: Rect,
  handle: ResizeHandleId,
  scale: number,
  altKey: boolean,
  measure: (w: SchematicWidget) => Rect,
): { widgets: SchematicWidget[]; guides: AlignmentGuide[] } {
  if (altKey) {
    return {
      guides: [],
      widgets: widgets.map((w) => (w.id === id ? { ...w, ...rect } : w)),
    };
  }
  const others = widgets.filter((w) => w.id !== id).map(measure);
  const snapped = computeResizeSnap(rect, handle, others, {
    threshold: SNAP_THRESHOLD_PX / scale,
    minWidth: SCHEMATIC_STYLE.minWidth,
    minHeight: WIDGET_MIN_HEIGHT,
  });
  return {
    guides: snapped.guides,
    widgets: widgets.map((w) =>
      w.id === id
        ? {
            ...w,
            x: Math.round(snapped.x),
            y: Math.round(snapped.y),
            width: Math.round(snapped.width),
            height: Math.round(snapped.height),
          }
        : w,
    ),
  };
}

/** Shared window mouse-drag lifecycle for resizing, middle-click pan, marquee, and cursor holds. */
export function startWindowDrag(
  container: HTMLElement | null,
  cursor: string,
  onMove?: (e: MouseEvent) => void,
  onEnd?: () => void,
): () => void {
  let active = true;
  if (container && cursor) container.style.cursor = cursor;
  const cleanup = () => {
    if (!active) return;
    active = false;
    if (container && cursor) container.style.cursor = "";
    if (onMove) window.removeEventListener("mousemove", onMove);
    window.removeEventListener("mouseup", finish);
    window.removeEventListener("blur", finish);
  };
  const finish = () => {
    cleanup();
    onEnd?.();
  };
  if (onMove) window.addEventListener("mousemove", onMove);
  window.addEventListener("mouseup", finish);
  window.addEventListener("blur", finish);
  return cleanup;
}
