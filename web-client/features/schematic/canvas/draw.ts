import { alphaOf } from "../../../lib/color.ts";
import { clamp } from "../../../lib/values.ts";
import { draggableSegments } from "../editing/segments.ts";
import { visibleArea, type Viewport } from "../editing/viewport.ts";
import { canConnect, isTap, reconnected, sameEnd, type Connection, type ConnectionEnd } from "../model/connection.ts";
import { boundsOf, distance, growRect, pointAlongLine, pointInRect, pointOn, type Point, type Rect, type Size } from "../model/geometry.ts";
import { attachEnd, junctions, widgetPorts } from "../model/ports.ts";
import { STEP, snapToGrid } from "../model/steps.ts";
import { SCREEN, canvasColors, lineOn } from "../model/style.ts";
import { routeToPoint } from "../routing/router.ts";
import { routeConnection } from "../routing/routes.ts";
import { Painter, layoutBadge } from "../widgets/painter.ts";
import { definitionOf, rectOf, type Widget } from "../widgets/registry.ts";
import { hasStaleRing } from "../widgets/source.ts";
import type { CanvasView, Readout } from "./canvas-view.ts";
import { drawingOrder, reshapableConnection } from "./pick.ts";

const LINE_WIDTH = 1.5;
const DASH = { length: 6, gap: 4 };
const ARROW = { length: 8, halfWidth: 3.5 };
const PORT_RADIUS = { normal: 3.5, highlighted: 4.5 };
const GUIDE_DOT_RADIUS = 2.25;
const PORT_DISPLAY_REACH = 140;
// Added to a color to make it transparent.
const ALPHA = { guide: "e6", segment: "73", marquee: "1f", hovered: "40", draft: "73" };
const FOCUS_DISTANCE = 7;
const READOUT_GAP = 10;
const READOUT_MARGIN = 4;
const GRID_LINE = { minSpacing: STEP };
const ARRIVING_OPACITY = 0.6;
const STALE_RING = { gap: 3, width: 2, dotSpacing: 4 };

export function drawCanvas(canvas: HTMLCanvasElement, view: CanvasView) {
  const colors = canvasColors();
  const { viewport, size, editor } = view;
  const { scale } = viewport;
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) return;

  const pixelRatio = window.devicePixelRatio || 1;
  const width = Math.round(size.width * pixelRatio),
    height = Math.round(size.height * pixelRatio);
  if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = colors.surface;
  ctx.fillRect(0, 0, width, height);
  if (editor.getState().isEditing && snapToGrid.isOn()) drawSteps(ctx, viewport, size, pixelRatio, width, height);
  ctx.setTransform(pixelRatio * scale, 0, 0, pixelRatio * scale, pixelRatio * viewport.x, pixelRatio * viewport.y);

  const painter = new Painter(ctx, scale, visibleArea(viewport, size, 2), view.readingPoint, view.chartTime);
  view.chartTime.startFrame(view.pointedWidget);
  drawConnections(painter, view);
  for (const widget of drawingOrder(editor)) {
    const rect = editor.layout.placed.get(widget.id)?.rect;
    if (!rect) continue;
    const definition = definitionOf(widget.kind);
    if (painter.isVisible(rect)) {
      definition.draw(painter, widget, rect);
      if (hasStaleRing(widget)) drawStaleRing(painter, rect, "borderRadius" in widget ? widget.borderRadius : 0);
    }
    const label = definition.outsideLabel?.(widget, rect);
    if (label) painter.badge(label);
  }
  const focused = view.focused?.();
  if (focused) painter.focusRing(growRect(focused, FOCUS_DISTANCE / scale));
  if (!editor.getState().isEditing) return;
  if (view.arriving) drawArriving(painter, view.arriving.widgets);
  if (!view.isPanning) drawSelection(painter, view);
  drawGuides(painter, view);
  if (view.marquee) {
    ctx.fillStyle = colors.accent + ALPHA.marquee;
    ctx.fillRect(view.marquee.x, view.marquee.y, view.marquee.width, view.marquee.height);
    painter.strokeRect(view.marquee, 0, 1 / scale, colors.accent);
  }
  if (view.draft) drawDraft(painter, view);
  else if (view.showsHandles) drawHandles(painter, view);
  if (view.readout) drawReadout(ctx, pixelRatio, view, view.readout);
}

// Dimmed grid lines while editing. Further out, every second line is left out so the grid stays quiet.
function drawSteps(
  ctx: CanvasRenderingContext2D,
  viewport: CanvasView["viewport"],
  size: CanvasView["size"],
  pixelRatio: number,
  width: number,
  height: number,
) {
  const { scale } = viewport;
  let spacing = STEP;
  while (spacing * scale < GRID_LINE.minSpacing) spacing *= 2;
  const view = visibleArea(viewport, size, 2);
  ctx.strokeStyle = canvasColors().step;
  ctx.lineWidth = 1;
  ctx.setLineDash([]);
  ctx.beginPath();
  for (let x = Math.floor(view.x / spacing) * spacing; x <= view.x + view.width; x += spacing) {
    const sx = Math.round((x * scale + viewport.x) * pixelRatio) + 0.5;
    ctx.moveTo(sx, 0);
    ctx.lineTo(sx, height);
  }
  for (let y = Math.floor(view.y / spacing) * spacing; y <= view.y + view.height; y += spacing) {
    const sy = Math.round((y * scale + viewport.y) * pixelRatio) + 0.5;
    ctx.moveTo(0, sy);
    ctx.lineTo(width, sy);
  }
  ctx.stroke();
}

function drawArriving(painter: Painter, widgets: readonly Widget[]) {
  painter.ctx.save();
  painter.ctx.globalAlpha = ARRIVING_OPACITY;
  for (const widget of widgets) definitionOf(widget.kind).draw(painter, widget, rectOf(widget));
  painter.ctx.restore();
}

// Places the readout centered below the item, flipping above it when space below runs out.
export function placeReadout(rect: Rect, badgeSize: Size, viewport: Viewport, canvasSize: Size): Point {
  const { width, height } = badgeSize;
  const left = rect.x * viewport.scale + viewport.x;
  const top = rect.y * viewport.scale + viewport.y;
  const bottom = (rect.y + rect.height) * viewport.scale + viewport.y;
  const centerX = left + (rect.width * viewport.scale) / 2;
  const below = bottom + READOUT_GAP;
  const above = top - READOUT_GAP - height;
  const y = below + height <= canvasSize.height - READOUT_MARGIN || above < READOUT_MARGIN ? below : above;
  return {
    x: clamp(centerX - width / 2, READOUT_MARGIN, Math.max(READOUT_MARGIN, canvasSize.width - width - READOUT_MARGIN)),
    y: clamp(y, READOUT_MARGIN, Math.max(READOUT_MARGIN, canvasSize.height - height - READOUT_MARGIN)),
  };
}

// The readout keeps its size at every zoom, and stays inside the canvas.
function drawReadout(ctx: CanvasRenderingContext2D, pixelRatio: number, { viewport, size, chartTime }: CanvasView, { text, rect }: Readout) {
  ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  const badge = layoutBadge(text, 12, { fontSize: 12, lineHeight: 14, padX: 6, padY: 3 }, (width, height) =>
    placeReadout(rect, { width, height }, viewport, size),
  );
  if (badge) new Painter(ctx, 1, { x: 0, y: 0, ...size }, null, chartTime).badge(badge);
}

export function drawStaleRing(painter: Painter, rect: Rect, borderRadius: number) {
  const { ctx, scale } = painter;
  const distance = (STALE_RING.gap + STALE_RING.width / 2) / scale;
  const ring = growRect(rect, distance);
  ctx.save();
  ctx.strokeStyle = canvasColors().stale;
  ctx.lineWidth = STALE_RING.width / scale;
  ctx.lineCap = "round";
  ctx.setLineDash([0, STALE_RING.dotSpacing / scale]);
  ctx.beginPath();
  ctx.roundRect(ring.x, ring.y, ring.width, ring.height, borderRadius > 0 ? borderRadius + distance : 0);
  ctx.stroke();
  ctx.restore();
}

function drawConnections(painter: Painter, view: CanvasView) {
  const { editor, hover } = view;
  const { selectedIds, isEditing } = editor.getState();
  const hovered = hover?.target.kind === "canvas" ? hover.target.clicked : hover?.target;
  const hoveredId = hovered?.kind === "connection" || hovered?.kind === "branch" ? hovered.connection.id : null;
  for (const connection of editor.shownDocument.connections) {
    const route = editor.layout.routes.get(connection.id) ?? [];
    const bounds = boundsOf(route);
    const margin = Math.max(connection.strokeWidth * 4, 24 / painter.scale);
    const isReplacedByDraft = connection.id === view.draft?.edited?.id;
    if (route.length < 2 || !bounds || isReplacedByDraft || !painter.isVisible(growRect(bounds, margin))) continue;
    drawConnection(painter, connection, route, {
      isSelected: isEditing && !view.isPanning && selectedIds.has(connection.id),
      isHovered: connection.id === hoveredId,
    });
  }
}

function drawConnection(
  painter: Painter,
  connection: Connection,
  route: readonly Point[],
  { isSelected, isHovered }: { isSelected: boolean; isHovered: boolean },
) {
  const { scale } = painter;
  const { strokeWidth, arrow, label, labelSize, showLabel } = connection;
  const strokeColor = lineOn(connection.strokeColor);
  const isDashed = connection.lineStyle === "dashed";
  const width = Math.max(strokeWidth, 1 / scale);

  const colors = canvasColors();
  if (isSelected) {
    drawLine(painter, route, { color: colors.accent, width: width + 2 / scale });
    if (isDashed || alphaOf(strokeColor) < 1) drawLine(painter, route, { color: colors.surface, width });
  } else if (isHovered) {
    drawLine(painter, route, { color: colors.line + ALPHA.hovered, width: width + 2 / scale });
  }
  drawLine(painter, route, {
    color: strokeColor,
    width,
    isDashed,
    startArrow: arrow === "start" || arrow === "both",
    endArrow: arrow === "end" || arrow === "both",
  });

  const radius = Math.max(strokeWidth * 1.5, 3 / scale);
  for (const [end, point] of [
    [connection.from, route[0]],
    [connection.to, route[route.length - 1]],
  ] as const) {
    if (!isTap(end)) continue;
    if (isSelected) painter.dot(point, radius + 1 / scale, colors.accent);
    painter.dot(point, Math.max(0.5 / scale, radius - width / 2), colors.line);
    painter.stroke(width, strokeColor);
  }

  const middle = pointAlongLine(route, 0.5)?.point;
  if (!showLabel || !middle) return;
  const badge = layoutBadge(label, labelSize, { fontSize: 12, lineHeight: 14, padX: 6, padY: 3 }, (w, h) => ({
    x: middle.x - w / 2,
    y: middle.y - h / 2,
  }));
  if (badge) painter.badge(badge, isSelected);
}

interface LineStyle {
  readonly color: string;
  readonly width: number;
  readonly isDashed?: boolean;
  readonly startArrow?: boolean;
  readonly endArrow?: boolean;
}

function drawLine(painter: Painter, route: readonly Point[], { color, width, isDashed, startArrow, endArrow }: LineStyle) {
  const { ctx, scale } = painter;
  const points = [...route];
  const arrowHeads: Point[][] = [];
  const arrowLength = Math.max(ARROW.length, width * 3.5),
    halfWidth = Math.max(ARROW.halfWidth, width * 1.65);

  const addArrow = (tipIndex: number, previousIndex: number) => {
    const tip = points[tipIndex],
      previous = points[previousIndex];
    const available = distance(tip, previous);
    if (available <= 1e-3) return;
    const length = Math.min(arrowLength, available * 0.85);
    const x = (tip.x - previous.x) / available,
      y = (tip.y - previous.y) / available;
    const half = halfWidth * (length / arrowLength);
    const base = { x: tip.x - x * length, y: tip.y - y * length };
    arrowHeads.push([tip, { x: base.x - y * half, y: base.y + x * half }, { x: base.x + y * half, y: base.y - x * half }]);
    const shortened = Math.min(Math.max(0, length - 0.5 / scale), available * 0.9);
    points[tipIndex] = { x: tip.x - x * shortened, y: tip.y - y * shortened };
  };
  if (startArrow) addArrow(0, 1);
  if (endArrow) addArrow(points.length - 1, points.length - 2);

  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = "butt";
  ctx.lineJoin = "miter";
  ctx.setLineDash(isDashed && DASH.length * scale >= 2 ? [DASH.length, DASH.gap] : []);
  ctx.beginPath();
  for (const p of points) ctx.lineTo(p.x, p.y);
  ctx.stroke();
  for (const head of arrowHeads) painter.polygon(head, color);
}

function drawSelection(painter: Painter, { editor }: CanvasView) {
  const { accent } = canvasColors();
  const { ctx, scale } = painter;
  const selected = editor.selectedWidgets.flatMap(({ id }) => editor.layout.placed.get(id) ?? []);
  for (const { rect } of selected) {
    if (!painter.isVisible(rect)) continue;
    painter.strokeRect(rect, 0, 1 / scale, accent);
    if (selected.length > 1) continue;
    const size = SCREEN.resizeHandle / scale;
    ctx.fillStyle = accent;
    for (const x of [rect.x, rect.x + rect.width]) {
      for (const y of [rect.y, rect.y + rect.height]) ctx.fillRect(x - size / 2, y - size / 2, size, size);
    }
  }
}

function drawGuides(painter: Painter, { guides }: CanvasView) {
  if (guides.length === 0) return;
  const { accent } = canvasColors();
  const { ctx, scale } = painter;
  const dots: Point[] = [];
  ctx.beginPath();
  for (const { axis, position, anchors } of guides) {
    const points = anchors.map((anchor) => pointOn(axis, position, anchor));
    const first = points[0],
      last = points[points.length - 1];
    ctx.moveTo(first.x, first.y);
    ctx.lineTo(last.x, last.y);
    dots.push(...points);
  }
  painter.stroke(1 / scale, accent + ALPHA.guide);
  for (const dot of dots) painter.dot(dot, GUIDE_DOT_RADIUS / scale, accent);
}

function drawPort(painter: Painter, point: Point, isHighlighted: boolean) {
  const { accent, line } = canvasColors();
  painter.dot(point, (isHighlighted ? PORT_RADIUS.highlighted : PORT_RADIUS.normal) / painter.scale, line);
  if (isHighlighted) painter.stroke(1 / painter.scale, accent);
}

function drawDraft(painter: Painter, { editor, draft }: CanvasView) {
  if (!draft) return;
  const { accent, line } = canvasColors();
  const { scale } = painter;
  const { layout, shownDocument } = editor;
  const { connections } = shownDocument;
  const { anchor, anchorPoint, edited, pointer, target } = draft;

  const start = attachEnd(anchor, layout);
  const end = target && attachEnd(target.end, layout);
  if (start) {
    const widgetRects = Array.from(layout.placed.values(), ({ rect }) => rect);
    const connection = edited && connections.find(({ id }) => id === edited.id);
    const waypoints = connection && target ? reconnected(connection, edited.end, target.end).waypoints : undefined;
    const [from, to] = edited?.end === "from" ? [end, start] : [start, end];
    drawLine(
      painter,
      from && to ? routeConnection(from, to, waypoints, widgetRects) : routeToPoint(start.facing(pointer), pointer, widgetRects),
      end
        ? { color: accent, width: Math.max(LINE_WIDTH, 1 / scale) + 1 / scale }
        : { color: line + ALPHA.draft, width: Math.max(LINE_WIDTH, 1 / scale), isDashed: true },
    );
  }

  const reach = PORT_DISPLAY_REACH / scale;
  const isTarget = (end: ConnectionEnd) => target !== null && sameEnd(target.end, end);
  const targetWidgetId = target && !isTap(target.end) ? target.end.widgetId : null;
  const isNear = (rect: Rect) => pointInRect(pointer, growRect(rect, reach));
  const places = [
    ...[...layout.placed.values()]
      .filter(({ widget, rect }) => painter.isVisible(rect) && (widget.id === targetWidgetId || isNear(rect)))
      .flatMap((placed) => widgetPorts(placed, connections)),
    ...junctions(connections, layout).filter(({ end, point }) => isTarget(end) || distance(pointer, point) <= reach),
  ];
  drawPort(painter, anchorPoint, true);
  for (const { end, point } of places) {
    if (canConnect(anchor, end, connections, edited?.id)) drawPort(painter, point, isTarget(end));
  }
  if (target) drawPort(painter, target.point, true);
}

function drawHandles(painter: Painter, { editor, hover, draggedSegment }: CanvasView) {
  const { scale } = painter;
  const { layout, shownDocument } = editor;
  const { accent, line } = canvasColors();
  const target = hover?.target;

  const single = reshapableConnection(editor);
  if (single) {
    const { route, connection } = single;
    const active = draggedSegment ?? (target?.kind === "segment" ? target.segment.index : null);
    if (active !== null && active < route.length - 1) {
      const width = Math.max(connection.strokeWidth, 1 / scale) + 4 / scale;
      drawLine(painter, [route[active], route[active + 1]], { color: accent + ALPHA.segment, width });
    }
    const along = SCREEN.segmentHandleLength / scale,
      across = SCREEN.segmentHandleThickness / scale;
    for (const { index, axis, middle } of draggableSegments(route, scale)) {
      const [width, height] = axis === "x" ? [along, across] : [across, along];
      const handle = { x: middle.x - width / 2, y: middle.y - height / 2, width, height };
      painter.fillRect(handle, 1 / scale, index === active ? accent : line);
      if (index !== active) painter.strokeRect(handle, 1 / scale, 1 / scale, accent);
    }
  }

  const shownIds = new Set([...editor.selectedWidgets.map(({ id }) => id), hover?.widgetId ?? ""]);
  for (const id of shownIds) {
    const placed = layout.placed.get(id);
    if (!placed || !painter.isVisible(placed.rect)) continue;
    for (const { end, point } of widgetPorts(placed, shownDocument.connections)) {
      if (target?.kind !== "port" || !sameEnd(target.end, end)) drawPort(painter, point, false);
    }
  }
  if (target?.kind === "port" || target?.kind === "junction" || target?.kind === "branch") drawPort(painter, target.point, true);
  if (single) for (const end of [single.route[0], single.route[single.route.length - 1]]) drawPort(painter, end, true);
}
