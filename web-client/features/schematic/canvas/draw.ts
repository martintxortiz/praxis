import { alphaOf } from "../../../lib/color.ts";
import { draggableSegments } from "../editing/segments.ts";
import { visibleArea } from "../editing/viewport.ts";
import { canConnect, isTap, reconnected, sameEnd, type Connection, type ConnectionEnd } from "../model/connection.ts";
import { boundsOf, distance, growRect, pointAlongLine, pointInRect, pointOn, type Point, type Rect } from "../model/geometry.ts";
import { attachEnd, junctions, widgetPorts } from "../model/ports.ts";
import { SCREEN, canvasColors } from "../model/style.ts";
import { routeToPoint } from "../routing/router.ts";
import { routeConnection } from "../routing/routes.ts";
import { Painter, layoutBadge } from "../widgets/painter.ts";
import { definitionOf } from "../widgets/registry.ts";
import { isStale, sourcesOf } from "../widgets/source.ts";
import type { CanvasView } from "./canvas-view.ts";
import { drawingOrder, reshapableConnection } from "./pick.ts";

const LINE_WIDTH = 1.5;
const DASH = { length: 6, gap: 4 };
const ARROW = { length: 8, halfWidth: 3.5 };
const PORT_RADIUS = { normal: 3.5, highlighted: 4.5 };
const GUIDE_DOT_RADIUS = 2.25;
/** While drawing a connection, ports are shown this far around the pointer. */
const PORT_DISPLAY_REACH = 140;
const ACCENT_TRANSPARENT = { guide: "rgba(50, 93, 205, 0.9)", segment: "rgba(50, 93, 205, 0.45)", marquee: "rgba(50, 93, 205, 0.12)" };
const WHITE = "#ffffff";
/** Outline of what has the keyboard focus. */
const FOCUS_DISTANCE = 7;
const FOCUS_WIDTH = 1.5;
/** Dotted ring around a widget whose channel is stale. The gap keeps it apart from a border of the same colour. */
const STALE_RING = { gap: 3, width: 2, dotSpacing: 4 };

/** Draws the visible part of the schematic: connections, then widgets, then whatever the user is doing. */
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
  ctx.setTransform(pixelRatio * scale, 0, 0, pixelRatio * scale, pixelRatio * viewport.x, pixelRatio * viewport.y);

  const painter = new Painter(ctx, scale, visibleArea(viewport, size, 2), view.readingPoint);
  drawConnections(painter, view);
  for (const widget of drawingOrder(editor)) {
    const rect = editor.layout.placed.get(widget.id)?.rect;
    if (!rect) continue;
    const definition = definitionOf(widget.kind);
    if (painter.isVisible(rect)) {
      definition.draw(painter, widget, rect);
      if (sourcesOf(widget).some(isStale)) drawStaleRing(painter, rect, "borderRadius" in widget ? widget.borderRadius : 0);
    }
    const label = definition.outsideLabel?.(widget, rect);
    if (label) painter.badge(label);
  }
  const focused = view.focused?.();
  if (focused) painter.strokeRect(growRect(focused, FOCUS_DISTANCE / scale), 0, FOCUS_WIDTH / scale, colors.accent);
  if (!editor.getState().isEditing) return;
  if (!view.isPanning) drawSelection(painter, view);
  drawGuides(painter, view);
  if (view.marquee) {
    ctx.fillStyle = ACCENT_TRANSPARENT.marquee;
    ctx.fillRect(view.marquee.x, view.marquee.y, view.marquee.width, view.marquee.height);
    painter.strokeRect(view.marquee, 0, 1 / scale, colors.accent);
  }
  if (view.draft) drawDraft(painter, view);
  else if (view.showsHandles) drawHandles(painter, view);
}

export function drawStaleRing(painter: Painter, rect: Rect, borderRadius: number) {
  const { ctx, scale } = painter;
  const distance = (STALE_RING.gap + STALE_RING.width / 2) / scale;
  const ring = growRect(rect, distance);
  ctx.save();
  ctx.strokeStyle = canvasColors().stale;
  ctx.lineWidth = STALE_RING.width / scale;
  // Dashes without a length and with round ends are dots.
  ctx.lineCap = "round";
  ctx.setLineDash([0, STALE_RING.dotSpacing / scale]);
  ctx.beginPath();
  ctx.roundRect(ring.x, ring.y, ring.width, ring.height, borderRadius > 0 ? borderRadius + distance : 0);
  ctx.stroke();
  ctx.restore();
}

// Connections

function drawConnections(painter: Painter, view: CanvasView) {
  const { editor, hover } = view;
  const { selectedIds, isEditing } = editor.getState();
  const hovered = hover?.target.kind === "canvas" ? hover.target.clicked : hover?.target;
  for (const connection of editor.shownDocument.connections) {
    const route = editor.layout.routes.get(connection.id) ?? [];
    const bounds = boundsOf(route);
    const margin = Math.max(connection.strokeWidth * 4, 24 / painter.scale);
    const isReplacedByDraft = connection.id === view.draft?.edited?.id;
    if (route.length < 2 || !bounds || isReplacedByDraft || !painter.isVisible(growRect(bounds, margin))) continue;
    drawConnection(painter, connection, route, {
      isSelected: isEditing && !view.isPanning && selectedIds.has(connection.id),
      isHovered: hovered?.kind === "connection" && hovered.connection.id === connection.id,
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
  const { strokeColor, strokeWidth, arrow, label, labelSize, showLabel } = connection;
  const isDashed = connection.lineStyle === "dashed";
  const width = Math.max(strokeWidth, 1 / scale);

  const colors = canvasColors();
  if (isSelected) {
    drawLine(painter, route, { color: colors.accent, width: width + 2 / scale });
    // Keep the outline from showing through gaps and transparent colours.
    if (isDashed || alphaOf(strokeColor) < 1) drawLine(painter, route, { color: colors.surface, width });
  } else if (isHovered) {
    drawLine(painter, route, { color: "rgba(255, 255, 255, 0.25)", width: width + 2 / scale });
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
    painter.dot(point, Math.max(0.5 / scale, radius - width / 2), WHITE);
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

  /** Adds an arrow head and ends the line just inside it, so the line does not stick out of the tip. */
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

// Editing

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
  painter.stroke(1 / scale, ACCENT_TRANSPARENT.guide);
  for (const dot of dots) painter.dot(dot, GUIDE_DOT_RADIUS / scale, accent);
}

function drawPort(painter: Painter, point: Point, isHighlighted: boolean) {
  painter.dot(point, (isHighlighted ? PORT_RADIUS.highlighted : PORT_RADIUS.normal) / painter.scale, WHITE);
  if (isHighlighted) painter.stroke(1 / painter.scale, canvasColors().accent);
}

/** The connection being drawn, and the places nearby where it can be attached. */
function drawDraft(painter: Painter, { editor, draft }: CanvasView) {
  if (!draft) return;
  const { accent } = canvasColors();
  const { scale } = painter;
  const { layout, shownDocument } = editor;
  const { connections } = shownDocument;
  const { anchor, anchorPoint, edited, pointer, target } = draft;

  const start = attachEnd(anchor, layout);
  const end = target && attachEnd(target.end, layout);
  if (start) {
    const widgetRects = Array.from(layout.placed.values(), ({ rect }) => rect);
    const connection = edited && connections.find(({ id }) => id === edited.id);
    // Routed in the same direction and through the same corners as after the drop, so that the line does not change then.
    const waypoints = connection && target ? reconnected(connection, edited.end, target.end).waypoints : undefined;
    const [from, to] = edited?.end === "from" ? [end, start] : [start, end];
    drawLine(
      painter,
      from && to ? routeConnection(from, to, waypoints, widgetRects) : routeToPoint(start.facing(pointer), pointer, widgetRects),
      end
        ? { color: accent, width: Math.max(LINE_WIDTH, 1 / scale) + 1 / scale }
        : { color: "rgba(255, 255, 255, 0.45)", width: Math.max(LINE_WIDTH, 1 / scale), isDashed: true },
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

/** Ports, junctions and segment handles that can be dragged. */
function drawHandles(painter: Painter, { editor, hover, draggedSegment }: CanvasView) {
  const { scale } = painter;
  const { layout, shownDocument } = editor;
  const target = hover?.target;

  const single = reshapableConnection(editor);
  if (single) {
    const { route, connection } = single;
    const active = draggedSegment ?? (target?.kind === "segment" ? target.segment.index : null);
    if (active !== null && active < route.length - 1) {
      const width = Math.max(connection.strokeWidth, 1 / scale) + 4 / scale;
      drawLine(painter, [route[active], route[active + 1]], { color: ACCENT_TRANSPARENT.segment, width });
    }
    const along = SCREEN.segmentHandleLength / scale,
      across = SCREEN.segmentHandleThickness / scale;
    const { accent } = canvasColors();
    for (const { index, axis, middle } of draggableSegments(route, scale)) {
      const [width, height] = axis === "x" ? [along, across] : [across, along];
      const handle = { x: middle.x - width / 2, y: middle.y - height / 2, width, height };
      painter.fillRect(handle, 1 / scale, index === active ? accent : WHITE);
      if (index !== active) painter.strokeRect(handle, 1 / scale, 1 / scale, accent);
    }
  }

  const shownIds = new Set([...editor.selectedWidgets.map(({ id }) => id), hover?.widgetId ?? ""]);
  for (const id of shownIds) {
    const placed = layout.placed.get(id);
    if (!placed || !painter.isVisible(placed.rect)) continue;
    for (const { end, point } of widgetPorts(placed, shownDocument.connections)) {
      drawPort(painter, point, target?.kind === "port" && sameEnd(target.end, end));
    }
  }
  if (target?.kind === "junction") drawPort(painter, target.point, true);
  if (single) for (const end of [single.route[0], single.route[single.route.length - 1]]) drawPort(painter, end, true);
}
