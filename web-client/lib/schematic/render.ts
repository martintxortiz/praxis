import { parseHexRgba } from "../color.ts";
import { formatTelemetryValue, telemetry } from "../telemetry.ts";
import { reorderItems } from "./document.ts";
import { samplePolylineAtT } from "./geometry.ts";
import {
  getCardMetrics,
  getChevronDepth,
  getFontMetrics,
  getLabelHorizontalInsets,
  getSequenceButtonRects,
  getSequenceMetrics,
  getToggleButtonRects,
  getToggleMetrics,
  layoutBoxLabelBadge,
  layoutConnectionLabelBadge,
  measureLabelSize,
  measureWidgetRect,
  truncateMono,
  type LabelBadgeLayout,
} from "./metrics.ts";
import {
  getEndpointT,
  getExistingTapNodes,
  getWidgetCustomPorts,
  getWidgetPortPoint,
  inferTapSide,
  isTapEndpoint,
  isValidConnectionTarget,
  isWidgetEndpoint,
  sameEndpoint,
} from "./ports.ts";
import { routeDraftPoints } from "./routing.ts";
import { getConnectionSegmentHandles } from "./segment-drag.ts";
import { drawParsedSvgSymbol } from "./svg-symbol.ts";
import {
  CONNECTION_SIDES,
  GUIDE_ANCHOR_RADIUS_PX,
  SCHEMATIC_STYLE,
  getConnectionArrow,
  getConnectionLineStyle,
  getConnectionStrokeColor,
  getConnectionStrokeWidth,
  getWidgetBorderRadius,
  getWidgetBorderWidth,
  getWidgetDefaultPortT,
  getWidgetFillColor,
  getWidgetLabelDirection,
  getWidgetMirror,
  getWidgetPortRadius,
  getWidgetSequenceState,
  getWidgetSequenceSubtitle,
  getWidgetStrokeColor,
  getWidgetToggleLeft,
  getWidgetToggleRight,
  getWidgetToggleValue,
  getWidgetValveRotation,
  getWidgetValveState,
  resolveWidgetSymbol,
  type AlignmentGuide,
  type ConnectionEndpoint,
  type ConnectionSide,
  type DraftConnection,
  type Point,
  type Rect,
  type SchematicConnection,
  type SchematicWidget,
  type TapNode,
  type TextAlign,
  type Viewport,
  type WidgetConnectionEndpoint,
} from "./types.ts";

export interface SchematicRenderState {
  widgets: readonly SchematicWidget[];
  connections: readonly SchematicConnection[];
  selectedIds: ReadonlySet<string>;
  selectedConnectionIds: ReadonlySet<string>;
  hoveredWidgetId: string | null;
  hoveredPort: WidgetConnectionEndpoint | null;
  hoveredTapNode: TapNode | null;
  hoveredConnectionId: string | null;
  hoveredSegmentHandle: { connectionId: string; index: number } | null;
  draggingSegment: { connectionId: string; index: number; waypoints: readonly Point[] } | null;
  draftConnection: DraftConnection | null;
  guides: readonly AlignmentGuide[];
  marquee: Rect | null;
  viewport: Viewport;
  width: number;
  height: number;
  isEditing: boolean;
  elevateSelected: boolean;
  spacePressed: boolean;
  dragStartPositions: ReadonlyMap<string, Point> | null;
  dragDelta: { dx: number; dy: number } | null;
  resizing: { id: string; rect: Rect } | null;
  routes: ReadonlyMap<string, Point[]>;
  obstacleRects: readonly Rect[];
}

interface ViewBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

const MIN_TEXT_PX = 2.5;
const S = SCHEMATIC_STYLE;

const alignX = (align: TextAlign, innerW: number, contentW: number) =>
  align === "center" ? Math.max(0, (innerW - contentW) / 2) : align === "right" ? Math.max(0, innerW - contentW) : 0;

const inView = (x: number, y: number, w: number, h: number, v: ViewBounds) =>
  !(x + w < v.minX || x > v.maxX || y + h < v.minY || y > v.maxY);

export function measureLiveWidget(widget: SchematicWidget): Rect {
  if (widget.width !== undefined && widget.height !== undefined) {
    return { x: widget.x, y: widget.y, width: widget.width, height: widget.height };
  }
  if (widget.kind === "asset" || widget.kind === "label" || widget.kind === "toggle" || widget.kind === "sequence") {
    return measureWidgetRect(widget);
  }
  return measureWidgetRect(
    widget,
    formatTelemetryValue(widget.channel ? telemetry.getLatest(widget.channel) : undefined, { precision: widget.precision }),
  );
}

export function resolveWidgetRenderRect(w: SchematicWidget, state: SchematicRenderState): Rect {
  if (state.resizing?.id === w.id) return state.resizing.rect;
  const start = state.dragStartPositions && state.dragDelta ? state.dragStartPositions.get(w.id) : undefined;
  const x = start ? start.x + state.dragDelta!.dx : w.x;
  const y = start ? start.y + state.dragDelta!.dy : w.y;
  if (w.kind === "asset" || (w.width !== undefined && w.height !== undefined)) {
    return { x, y, width: w.width!, height: w.height! };
  }
  const base = measureLiveWidget(w);
  return { x, y, width: base.width, height: base.height };
}

function fillRoundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, color: string) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
}

function strokeInsetRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, bw: number, color: string) {
  if (bw <= 0) return;
  ctx.setLineDash([]);
  ctx.beginPath();
  if (w > bw && h > bw) {
    ctx.roundRect(x + bw / 2, y + bw / 2, w - bw, h - bw, Math.max(0, r - bw / 2));
    ctx.strokeStyle = color;
    ctx.lineWidth = bw;
    ctx.stroke();
  } else {
    ctx.fillStyle = color;
    ctx.roundRect(x, y, w, h, r);
    ctx.fill();
  }
}

function drawBadge(ctx: CanvasRenderingContext2D, badge: LabelBadgeLayout, scale: number, selected = false) {
  fillRoundedRect(ctx, badge.x, badge.y, badge.width, badge.height, S.cornerRadius, S.background);
  if (selected) strokeInsetRect(ctx, badge.x, badge.y, badge.width, badge.height, S.cornerRadius, 1 / scale, S.accent);
  if (badge.fontSize * scale >= MIN_TEXT_PX) {
    ctx.font = `${badge.fontSize}px ${S.fontFamily}`;
    ctx.fillStyle = S.titleFill;
    ctx.fillText(badge.text, badge.textX, badge.baselineY);
  }
}

function drawPolyline(
  ctx: CanvasRenderingContext2D,
  points: readonly Point[],
  strokeStyle: string,
  lineWidth: number,
  scale: number,
  dashed = false,
  startArrow = false,
  endArrow = false,
) {
  if (points.length < 2) return;
  const effW = Math.max(lineWidth, 1 / scale);
  const arrowLen = Math.max(S.connectionArrowLength, effW * 3.5);
  const arrowHW = Math.max(S.connectionArrowHalfWidth, effW * 1.65);
  const pts = points.map((p) => ({ x: p.x, y: p.y }));
  const arrows: { bx: number; by: number; tip: Point; ux: number; uy: number; hw: number }[] = [];

  const collectArrow = (tipIdx: number, prevIdx: number) => {
    const tip = pts[tipIdx];
    const prev = pts[prevIdx];
    const segLen = Math.hypot(tip.x - prev.x, tip.y - prev.y);
    if (segLen <= 1e-3) return;
    const len = Math.min(arrowLen, segLen * 0.85);
    const ux = (tip.x - prev.x) / segLen;
    const uy = (tip.y - prev.y) / segLen;
    arrows.push({ bx: tip.x - ux * len, by: tip.y - uy * len, tip, ux, uy, hw: arrowHW * (len / arrowLen) });
    const trim = Math.min(Math.max(0, len - 0.5 / scale), segLen * 0.9);
    pts[tipIdx] = { x: tip.x - ux * trim, y: tip.y - uy * trim };
  };
  if (startArrow) collectArrow(0, 1);
  if (endArrow) collectArrow(pts.length - 1, pts.length - 2);

  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = effW;
  ctx.lineCap = "butt";
  ctx.lineJoin = "miter";
  ctx.setLineDash(dashed && S.connectionDashLength * scale >= 2 ? [S.connectionDashLength, S.connectionDashGap] : []);
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.stroke();

  if (arrows.length > 0) {
    ctx.setLineDash([]);
    ctx.fillStyle = strokeStyle;
    for (const a of arrows) {
      ctx.beginPath();
      ctx.moveTo(a.tip.x, a.tip.y);
      ctx.lineTo(a.bx - a.uy * a.hw, a.by + a.ux * a.hw);
      ctx.lineTo(a.bx + a.uy * a.hw, a.by - a.ux * a.hw);
      ctx.closePath();
      ctx.fill();
    }
  }
}

function drawConnections(ctx: CanvasRenderingContext2D, state: SchematicRenderState, view: ViewBounds, canEdit: boolean) {
  const scale = state.viewport.scale;
  const hiddenId = state.draftConnection?.mode !== "create" ? state.draftConnection?.connectionId : undefined;
  let singleConn: { conn: SchematicConnection; points: Point[] } | null = null;

  for (const conn of state.connections) {
    if (conn.id === hiddenId) continue;
    const points = state.routes.get(conn.id);
    if (!points || points.length < 2) continue;

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of points) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
    const strokeW = getConnectionStrokeWidth(conn);
    const cull = Math.max(strokeW * 4, 24 / scale);
    if (maxX + cull < view.minX || minX - cull > view.maxX || maxY + cull < view.minY || minY - cull > view.maxY) continue;

    const effW = Math.max(strokeW, 1 / scale);
    const isSelected = canEdit && state.selectedConnectionIds.has(conn.id);
    const isHovered = canEdit && state.hoveredConnectionId === conn.id;
    const dashed = getConnectionLineStyle(conn) === "dashed";
    const arrow = getConnectionArrow(conn);
    const strokeHex = getConnectionStrokeColor(conn);

    if (isSelected) {
      drawPolyline(ctx, points, S.accent, effW + 2 / scale, scale);
      if (dashed || (parseHexRgba(strokeHex)?.a ?? 1) < 1) drawPolyline(ctx, points, S.surface, effW, scale);
      if (state.selectedConnectionIds.size === 1 && state.selectedIds.size === 0) singleConn = { conn, points };
    } else if (isHovered) {
      drawPolyline(ctx, points, "rgba(255, 255, 255, 0.25)", effW + 2 / scale, scale);
    }

    drawPolyline(ctx, points, strokeHex, strokeW, scale, dashed, arrow === "start" || arrow === "both", arrow === "end" || arrow === "both");

    const tapR = Math.max(strokeW * 1.5, 3 / scale);
    for (const [isTap, pt] of [[isTapEndpoint(conn.from), points[0]], [isTapEndpoint(conn.to), points[points.length - 1]]] as const) {
      if (!isTap) continue;
      if (isSelected) {
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, tapR + 1 / scale, 0, Math.PI * 2);
        ctx.fillStyle = S.accent;
        ctx.fill();
      }
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, Math.max(0.5 / scale, tapR - effW / 2), 0, Math.PI * 2);
      ctx.fillStyle = "#ffffff";
      ctx.fill();
      ctx.setLineDash([]);
      ctx.lineWidth = effW;
      ctx.strokeStyle = strokeHex;
      ctx.stroke();
    }

    const badge = layoutConnectionLabelBadge(conn, points);
    if (badge) drawBadge(ctx, badge, scale, isSelected);
  }
  return singleConn;
}

function drawWidget(ctx: CanvasRenderingContext2D, w: SchematicWidget, r: Rect, state: SchematicRenderState, view: ViewBounds) {
  const scale = state.viewport.scale;
  const { x, y, width: cardW, height: h } = r;

  if (w.kind === "asset") {
    const badge = layoutBoxLabelBadge(w, r);
    if (inView(x, y, cardW, h, view)) {
      const sym = resolveWidgetSymbol(w);
      if (sym) {
        const isValveState = sym.interactiveState === "valve";
        const isClosed = isValveState && getWidgetValveState(w) === "closed";
        const stateColor = isValveState ? (isClosed ? S.valveClosedColor : S.valveOpenColor) : null;
        const renderRotation = getWidgetValveRotation(w) + (isClosed ? 90 : 0);
        drawParsedSvgSymbol(ctx, sym.parsed, r, {
          rotationDeg: renderRotation,
          mirror: getWidgetMirror(w),
          pinchX: sym.pinchX,
          pinchY: sym.pinchY,
          originX: sym.originX,
          originY: sym.originY,
          left: sym.left,
          right: sym.right,
          above: sym.above,
          below: sym.below,
          strokeColor: getWidgetStrokeColor(w),
          fillColor: getWidgetFillColor(w),
          stateColor,
          strokeWidth: getWidgetBorderWidth(w),
        });
      } else {
        const rad = getWidgetBorderRadius(w);
        const fillHex = getWidgetFillColor(w);
        if (fillHex) fillRoundedRect(ctx, x, y, cardW, h, rad, fillHex);
        strokeInsetRect(ctx, x, y, cardW, h, rad, getWidgetBorderWidth(w), getWidgetStrokeColor(w));
      }
    }
    if (badge && inView(badge.x, badge.y, badge.width, badge.height, view)) drawBadge(ctx, badge, scale);
    return;
  }

  if (!inView(x, y, cardW, h, view)) return;

  if (w.kind === "label") {
    const m = getCardMetrics(w.size);
    const dir = getWidgetLabelDirection(w);
    const rawText = w.label ?? "Label";
    const lw = w.width !== undefined || state.resizing?.id === w.id ? cardW : measureLabelSize({ text: rawText, height: h, direction: dir, size: w.size }).width;
    const fillHex = getWidgetFillColor(w) ?? S.background;
    const bw = getWidgetBorderWidth(w);
    const strokeHex = getWidgetStrokeColor(w);

    if (dir === "center") {
      const rad = getWidgetBorderRadius(w);
      fillRoundedRect(ctx, x, y, lw, h, rad, fillHex);
      strokeInsetRect(ctx, x, y, lw, h, rad, bw, strokeHex);
    } else {
      const trace = () => {
        const c = getChevronDepth(lw, h);
        const midY = y + h / 2;
        ctx.beginPath();
        if (dir === "right") {
          ctx.moveTo(x, y); ctx.lineTo(x + lw - c, y); ctx.lineTo(x + lw, midY);
          ctx.lineTo(x + lw - c, y + h); ctx.lineTo(x, y + h); ctx.lineTo(x + c, midY);
        } else {
          ctx.moveTo(x + c, y); ctx.lineTo(x + lw, y); ctx.lineTo(x + lw - c, midY);
          ctx.lineTo(x + lw, y + h); ctx.lineTo(x + c, y + h); ctx.lineTo(x, midY);
        }
        ctx.closePath();
      };
      trace();
      ctx.fillStyle = fillHex;
      ctx.fill();
      if (bw > 0) {
        ctx.save();
        trace();
        ctx.clip();
        ctx.setLineDash([]);
        ctx.strokeStyle = strokeHex;
        ctx.lineWidth = bw * 2;
        ctx.stroke();
        ctx.restore();
      }
    }

    if (m.textFontSize * scale >= MIN_TEXT_PX) {
      const insets = getLabelHorizontalInsets(lw, h, dir, m.paddingX);
      const innerW = Math.max(0, lw - insets.left - insets.right);
      const clipped = truncateMono(rawText, innerW, m.textFontSize);
      if (clipped) {
        const tm = getFontMetrics(m.textFontSize);
        ctx.font = `${m.textFontSize}px ${S.fontFamily}`;
        ctx.fillStyle = S.textFill;
        ctx.fillText(clipped, x + insets.left + Math.max(0, (innerW - Math.min(clipped.length * tm.charWidth, innerW)) / 2), y + (h - m.textHeight) / 2 + tm.baselineOffset);
      }
    }
    return;
  }

  if (w.kind === "toggle") {
    const showLabel = w.showLabel !== false;
    const m = getToggleMetrics(w.size);
    const rad = getWidgetBorderRadius(w);
    const active = getWidgetToggleValue(w);
    fillRoundedRect(ctx, x, y, cardW, h, rad, getWidgetFillColor(w) ?? S.background);
    strokeInsetRect(ctx, x, y, cardW, h, rad, getWidgetBorderWidth(w), getWidgetStrokeColor(w));

    const { track, buttons } = getToggleButtonRects(r, { showLabel, size: w.size });

    if (showLabel && m.titleFontSize * scale >= MIN_TEXT_PX) {
      const tm = getFontMetrics(m.titleFontSize);
      const titleText = truncateMono(w.label ?? "", track.width, m.titleFontSize);
      if (titleText) {
        ctx.font = `${m.titleFontSize}px ${S.fontFamily}`;
        ctx.fillStyle = S.titleFill;
        ctx.fillText(titleText, track.x, y + m.paddingY + tm.baselineOffset);
      }
    }

    if (buttons.length === 2) {
      const [leftBtn, rightBtn] = buttons;
      const trackRad = Math.min(rad, track.height / 2);
      if (showLabel) fillRoundedRect(ctx, track.x, track.y, track.width, track.height, trackRad, S.toggleTrack);

      const activeRect = active === "left" ? leftBtn.rect : rightBtn.rect;
      fillRoundedRect(ctx, activeRect.x, activeRect.y, activeRect.width, activeRect.height, trackRad, S.toggleActive);

      if (m.optFontSize * scale >= MIN_TEXT_PX) {
        const om = getFontMetrics(m.optFontSize);
        const maxOptW = Math.max(0, leftBtn.rect.width - m.optPadX);
        const baselineY = leftBtn.rect.y + (leftBtn.rect.height - m.optFontSize) / 2 + om.baselineOffset;
        ctx.font = `${m.optFontSize}px ${S.fontFamily}`;
        const drawOpt = (raw: string, b: Rect, isActive: boolean) => {
          const text = truncateMono(raw, maxOptW, m.optFontSize);
          if (!text) return;
          const tw = Math.min(text.length * om.charWidth, maxOptW);
          ctx.fillStyle = isActive ? S.textFill : S.unitFill;
          ctx.fillText(text, b.x + Math.max(0, (b.width - tw) / 2), baselineY);
        };
        drawOpt(getWidgetToggleLeft(w), leftBtn.rect, active === "left");
        drawOpt(getWidgetToggleRight(w), rightBtn.rect, active === "right");
      }
    }
    return;
  }

  if (w.kind === "sequence") {
    const showSub = w.showLabel !== false;
    const m = getSequenceMetrics(w.size);
    const rad = getWidgetBorderRadius(w);
    const seqState = getWidgetSequenceState(w);
    fillRoundedRect(ctx, x, y, cardW, h, rad, getWidgetFillColor(w) ?? S.background);
    strokeInsetRect(ctx, x, y, cardW, h, rad, getWidgetBorderWidth(w), getWidgetStrokeColor(w));

    const buttons = getSequenceButtonRects(r, w.size);
    const textMaxW = Math.max(0, (buttons[0]?.rect.x ?? x + cardW - m.paddingX) - (x + m.paddingX) - m.controlsGap);

    const drawLinkIcon = (cx: number, cy: number, s: number) => {
      const rLoop = s * 0.19;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-Math.PI / 4);
      ctx.strokeStyle = S.titleFill;
      ctx.lineWidth = Math.max(1, s * 0.12);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(-s * 0.1, -rLoop);
      ctx.lineTo(-s * 0.28, -rLoop);
      ctx.arc(-s * 0.28, 0, rLoop, -Math.PI / 2, Math.PI / 2, true);
      ctx.lineTo(-s * 0.1, rLoop);
      ctx.moveTo(s * 0.1, -rLoop);
      ctx.lineTo(s * 0.28, -rLoop);
      ctx.arc(s * 0.28, 0, rLoop, -Math.PI / 2, Math.PI / 2, false);
      ctx.lineTo(s * 0.1, rLoop);
      ctx.moveTo(-s * 0.18, 0);
      ctx.lineTo(s * 0.18, 0);
      ctx.stroke();
      ctx.restore();
    };

    if (textMaxW > 0 && m.nameFontSize * scale >= MIN_TEXT_PX) {
      const subText = showSub ? truncateMono(getWidgetSequenceSubtitle(w), textMaxW, m.titleFontSize) : "";
      const hasLink = textMaxW >= m.linkSize + m.linkGap + 6;
      const nameX = x + m.paddingX + (hasLink ? m.linkSize + m.linkGap : 0);
      const nameMaxW = Math.max(0, textMaxW - (hasLink ? m.linkSize + m.linkGap : 0));
      const nameText = truncateMono(w.label ?? "SEQUENCE", nameMaxW, m.nameFontSize);
      const hasSubRow = showSub && subText.length > 0;
      const nm = getFontMetrics(m.nameFontSize);
      const nameRowTop =
        hasSubRow && m.titleFontSize * scale >= MIN_TEXT_PX
          ? y + (h - (m.titleHeight + m.rowGap + m.nameHeight)) / 2 + m.titleHeight + m.rowGap
          : y + (h - m.nameHeight) / 2;

      if (hasSubRow && m.titleFontSize * scale >= MIN_TEXT_PX) {
        const tm = getFontMetrics(m.titleFontSize);
        const topY = y + (h - (m.titleHeight + m.rowGap + m.nameHeight)) / 2;
        ctx.font = `${m.titleFontSize}px ${S.fontFamily}`;
        ctx.fillStyle = S.titleFill;
        ctx.fillText(subText, x + m.paddingX, topY + tm.baselineOffset);
      }
      const nameBaselineY = nameRowTop + nm.baselineOffset;
      if (hasLink) drawLinkIcon(x + m.paddingX + m.linkSize / 2, nameBaselineY - m.nameFontSize * 0.36, m.linkSize);
      if (nameText) {
        ctx.font = `${m.nameFontSize}px ${S.fontFamily}`;
        ctx.fillStyle = S.textFill;
        ctx.fillText(nameText, nameX, nameBaselineY);
      }
    }

    for (const { action, rect: b } of buttons) {
      const isActive = action === seqState;
      const bg = isActive
        ? action === "running"
          ? S.sequenceRunBg
          : action === "paused"
            ? S.sequencePauseBg
            : S.sequenceStopBg
        : S.sequenceButtonBg;
      const fg = isActive ? "#ffffff" : S.unitFill;
      fillRoundedRect(ctx, b.x, b.y, b.width, b.height, Math.min(rad, b.width / 2), bg);

      const cx = b.x + b.width / 2;
      const cy = b.y + b.height / 2;
      const glyph = b.width * 0.36;
      ctx.fillStyle = fg;
      if (action === "paused") {
        const barW = Math.max(1.5, glyph * 0.32);
        const gap = Math.max(1.5, glyph * 0.28);
        const barH = glyph * 1.15;
        ctx.fillRect(cx - gap / 2 - barW, cy - barH / 2, barW, barH);
        ctx.fillRect(cx + gap / 2, cy - barH / 2, barW, barH);
      } else if (action === "running") {
        const rTri = glyph * 0.62;
        ctx.beginPath();
        ctx.moveTo(cx - rTri * 0.7, cy - rTri);
        ctx.lineTo(cx + rTri * 1.05, cy);
        ctx.lineTo(cx - rTri * 0.7, cy + rTri);
        ctx.closePath();
        ctx.fill();
      } else {
        const sq = glyph * 1.05;
        ctx.fillRect(cx - sq / 2, cy - sq / 2, sq, sq);
      }
    }
    return;
  }

  const showLabel = w.showLabel !== false;
  const m = getCardMetrics(w.size);
  const rad = getWidgetBorderRadius(w);
  fillRoundedRect(ctx, x, y, cardW, h, rad, getWidgetFillColor(w) ?? S.background);
  strokeInsetRect(ctx, x, y, cardW, h, rad, getWidgetBorderWidth(w), getWidgetStrokeColor(w));
  if (m.textFontSize * scale < MIN_TEXT_PX) return;

  const align = w.align ?? "left";
  const vm = getFontMetrics(m.textFontSize);
  const um = getFontMetrics(m.unitFontSize);
  const unitRaw = w.unit ?? "";
  const innerW = Math.max(0, cardW - m.paddingX * 2);
  const maxValW = unitRaw ? Math.max(0, innerW - Math.ceil(unitRaw.length * um.charWidth) - 2 - m.unitGap) : innerW;
  const valY = showLabel ? y + m.paddingY + m.titleHeight + m.contentGap + vm.baselineOffset : y + (h - m.textHeight) / 2 + vm.baselineOffset;

  if (showLabel && m.titleFontSize * scale >= MIN_TEXT_PX) {
    const tm = getFontMetrics(m.titleFontSize);
    const title = truncateMono(w.title ?? (w.channel || "Value"), innerW, m.titleFontSize);
    ctx.font = `${m.titleFontSize}px ${S.fontFamily}`;
    ctx.fillStyle = S.titleFill;
    ctx.fillText(title, x + m.paddingX + alignX(align, innerW, title.length * tm.charWidth), y + m.paddingY + tm.baselineOffset);
  }

  const valText = formatTelemetryValue(w.channel ? telemetry.getLatest(w.channel) : undefined, { precision: w.precision });
  const clippedVal = truncateMono(valText, maxValW, m.textFontSize);
  const drawnValW = Math.min(Math.ceil(clippedVal.length * vm.charWidth), maxValW);
  const rowX = x + m.paddingX + alignX(align, innerW, unitRaw ? drawnValW + m.unitGap + Math.ceil(unitRaw.length * um.charWidth) : drawnValW);
  ctx.font = `${m.textFontSize}px ${S.fontFamily}`;
  ctx.fillStyle = S.textFill;
  ctx.fillText(clippedVal, rowX, valY);
  if (unitRaw && m.unitFontSize * scale >= MIN_TEXT_PX) {
    ctx.font = `${m.unitFontSize}px ${S.fontFamily}`;
    ctx.fillStyle = S.unitFill;
    ctx.fillText(unitRaw, rowX + drawnValW + m.unitGap, valY);
  }
}

function resolveDraftEndpoint(
  ep: ConnectionEndpoint,
  toward: Point,
  routes: ReadonlyMap<string, readonly Point[]>,
  getRect: (id: string) => Rect | null,
  getRadius: (id: string) => number,
  getDefaultT: (id: string, side: ConnectionSide) => number,
): { rect: Rect; side: ConnectionSide; point: Point; t?: number; borderRadius?: number } | null {
  if (isTapEndpoint(ep)) {
    const pts = routes.get(ep.connectionId);
    const sampled = pts ? samplePolylineAtT(pts, ep.t) : null;
    return sampled
      ? { rect: { x: sampled.point.x, y: sampled.point.y, width: 0, height: 0 }, side: inferTapSide(sampled.point, sampled.orientation, toward), point: sampled.point }
      : null;
  }
  const rect = getRect(ep.widgetId);
  if (!rect) return null;
  const t = getEndpointT(ep, getDefaultT(ep.widgetId, ep.side));
  const borderRadius = getRadius(ep.widgetId);
  return { rect, side: ep.side, point: getWidgetPortPoint(rect, ep.side, t, borderRadius), t, borderRadius };
}

function drawEditOverlays(
  ctx: CanvasRenderingContext2D,
  state: SchematicRenderState,
  view: ViewBounds,
  canEdit: boolean,
  getRect: (id: string) => Rect | null,
  getRadius: (id: string) => number,
  getDefaultT: (id: string, side: ConnectionSide) => number,
  singleConn: { conn: SchematicConnection; points: Point[] } | null,
) {
  const scale = state.viewport.scale;

  if (canEdit && state.selectedIds.size > 0) {
    const single = state.selectedIds.size === 1;
    const hs = S.resizeHandleSize / scale;
    const half = hs / 2;
    for (const id of state.selectedIds) {
      const r = getRect(id);
      if (!r || !inView(r.x, r.y, r.width, r.height, view)) continue;
      strokeInsetRect(ctx, r.x, r.y, r.width, r.height, 0, 1 / scale, S.accent);
      if (single) {
        ctx.fillStyle = S.accent;
        for (const [cx, cy] of [[r.x, r.y], [r.x + r.width, r.y], [r.x, r.y + r.height], [r.x + r.width, r.y + r.height]]) {
          ctx.fillRect(cx - half, cy - half, hs, hs);
        }
      }
    }
  }

  if (state.isEditing && state.guides.length > 0) {
    ctx.setLineDash([]);
    ctx.strokeStyle = "rgba(50, 93, 205, 0.9)";
    ctx.lineWidth = 1 / scale;
    ctx.beginPath();
    for (const g of state.guides) {
      if (g.orientation === "vertical") { ctx.moveTo(g.position, g.start); ctx.lineTo(g.position, g.end); }
      else { ctx.moveTo(g.start, g.position); ctx.lineTo(g.end, g.position); }
    }
    ctx.stroke();
    ctx.fillStyle = S.accent;
    const ar = GUIDE_ANCHOR_RADIUS_PX / scale;
    for (const g of state.guides) {
      for (const a of g.anchors) {
        ctx.beginPath();
        ctx.arc(g.orientation === "vertical" ? g.position : a, g.orientation === "vertical" ? a : g.position, ar, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  if (state.isEditing && state.marquee) {
    const m = state.marquee;
    ctx.fillStyle = "rgba(50, 93, 205, 0.12)";
    ctx.fillRect(m.x, m.y, m.width, m.height);
    strokeInsetRect(ctx, m.x, m.y, m.width, m.height, 0, 1 / scale, S.accent);
  }

  if (!canEdit) return;

  let draftAnchorPt: Point | null = null;
  if (state.draftConnection) {
    const draft = state.draftConnection;
    const anchor = resolveDraftEndpoint(draft.anchor, draft.snapped?.point ?? draft.cursor, state.routes, getRect, getRadius, getDefaultT);
    if (anchor) {
      draftAnchorPt = anchor.point;
      const snapped = draft.snapped ? resolveDraftEndpoint(draft.snapped, anchor.point, state.routes, getRect, getRadius, getDefaultT) : null;
      const pts = routeDraftPoints(anchor.rect, anchor.side, draft.cursor, snapped, {
        t: anchor.t,
        borderRadius: anchor.borderRadius,
        obstacles: state.obstacleRects,
      });
      if (snapped) {
        drawPolyline(ctx, pts, S.accent, S.connectionWidth + 1 / scale, scale, false);
      } else {
        drawPolyline(ctx, pts, "rgba(255, 255, 255, 0.45)", S.connectionWidth, scale, true);
      }
    }
  }

  if (!state.draftConnection && !state.dragStartPositions && !state.resizing && !state.marquee && singleConn) {
    const activeSegIdx =
      state.draggingSegment?.connectionId === singleConn.conn.id
        ? state.draggingSegment.index
        : state.hoveredSegmentHandle?.connectionId === singleConn.conn.id
          ? state.hoveredSegmentHandle.index
          : null;
    if (activeSegIdx !== null && activeSegIdx >= 0 && activeSegIdx < singleConn.points.length - 1) {
      const segW = Math.max(getConnectionStrokeWidth(singleConn.conn), 1 / scale) + 4 / scale;
      drawPolyline(
        ctx,
        [singleConn.points[activeSegIdx], singleConn.points[activeSegIdx + 1]],
        "rgba(50, 93, 205, 0.45)",
        segW,
        scale,
      );
    }
    const hLen = S.segmentHandleLength / scale;
    const hThick = S.segmentHandleThickness / scale;
    for (const h of getConnectionSegmentHandles(singleConn.points, scale)) {
      const wDim = h.orientation === "horizontal" ? hLen : hThick;
      const hDim = h.orientation === "horizontal" ? hThick : hLen;
      const active = activeSegIdx === h.index;
      fillRoundedRect(ctx, h.midpoint.x - wDim / 2, h.midpoint.y - hDim / 2, wDim, hDim, 1 / scale, active ? S.accent : "#ffffff");
      if (!active) strokeInsetRect(ctx, h.midpoint.x - wDim / 2, h.midpoint.y - hDim / 2, wDim, hDim, 1 / scale, 1 / scale, S.accent);
    }
  }

  // Port dots (either nearby valid draft targets or hovered/selected widgets).
  const dots: { point: Point; highlighted: boolean }[] = [];
  const widgetPorts = (id: string, customs: ReadonlyMap<string, WidgetConnectionEndpoint[]>): WidgetConnectionEndpoint[] => [
    ...CONNECTION_SIDES.map((side) => ({ widgetId: id, side })),
    ...(customs.get(id) ?? []),
  ];

  if (state.draftConnection) {
    const draft = state.draftConnection;
    const nearbyPad = 140 / scale;
    const snappedWidgetId = draft.snapped && isWidgetEndpoint(draft.snapped) ? draft.snapped.widgetId : null;
    if (draftAnchorPt) dots.push({ point: draftAnchorPt, highlighted: true });
    const customs = getWidgetCustomPorts(state.connections, undefined, getDefaultT);
    for (const w of state.widgets) {
      const r = getRect(w.id);
      if (!r || !inView(r.x, r.y, r.width, r.height, view)) continue;
      const nearCursor =
        w.id === snappedWidgetId ||
        (draft.cursor.x >= r.x - nearbyPad &&
          draft.cursor.x <= r.x + r.width + nearbyPad &&
          draft.cursor.y >= r.y - nearbyPad &&
          draft.cursor.y <= r.y + r.height + nearbyPad);
      if (!nearCursor) continue;
      const rad = getWidgetPortRadius(w);
      for (const ep of widgetPorts(w.id, customs)) {
        if (!sameEndpoint(ep, draft.anchor) && isValidConnectionTarget(draft.anchor, ep, state.connections, draft.connectionId)) {
          dots.push({ point: getWidgetPortPoint(r, ep.side, getEndpointT(ep, getWidgetDefaultPortT(w, ep.side)), rad), highlighted: draft.snapped !== null && sameEndpoint(draft.snapped, ep) });
        }
      }
    }
    for (const node of getExistingTapNodes(state.connections, state.routes)) {
      if (!inView(node.point.x, node.point.y, 0, 0, view)) continue;
      const isSnappedTap = draft.snapped !== null && isTapEndpoint(draft.snapped) && sameEndpoint(draft.snapped, { kind: "tap", connectionId: node.connectionId, t: node.t });
      if (!isSnappedTap && Math.hypot(draft.cursor.x - node.point.x, draft.cursor.y - node.point.y) > nearbyPad) continue;
      const cand: ConnectionEndpoint = { kind: "tap", connectionId: node.connectionId, t: node.t };
      if (!sameEndpoint(cand, draft.anchor) && isValidConnectionTarget(draft.anchor, cand, state.connections, draft.connectionId)) {
        dots.push({ point: node.point, highlighted: isSnappedTap });
      }
    }
    if (draft.snapped && (isTapEndpoint(draft.snapped) || (isWidgetEndpoint(draft.snapped) && draft.snapped.t !== undefined))) {
      dots.push({ point: draft.snapped.point, highlighted: true });
    }
  } else if (!state.dragStartPositions && !state.resizing && !state.marquee) {
    const portIds = new Set<string>(state.selectedIds);
    if (state.hoveredWidgetId) portIds.add(state.hoveredWidgetId);
    const customs = getWidgetCustomPorts(state.connections, portIds, getDefaultT);
    for (const id of portIds) {
      const r = getRect(id);
      if (!r || !inView(r.x, r.y, r.width, r.height, view)) continue;
      const rad = getRadius(id);
      for (const ep of widgetPorts(id, customs)) {
        dots.push({ point: getWidgetPortPoint(r, ep.side, getEndpointT(ep, getDefaultT(id, ep.side)), rad), highlighted: state.hoveredPort !== null && sameEndpoint(state.hoveredPort, ep) });
      }
    }
    if (state.hoveredTapNode) dots.push({ point: state.hoveredTapNode.point, highlighted: true });
    if (singleConn) {
      dots.push({ point: singleConn.points[0], highlighted: true });
      dots.push({ point: singleConn.points[singleConn.points.length - 1], highlighted: true });
    }
  }

  for (const { point: pt, highlighted } of dots) {
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, (highlighted ? S.portDotHoverRadius : S.portDotRadius) / scale, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    if (highlighted) {
      ctx.setLineDash([]);
      ctx.lineWidth = 1 / scale;
      ctx.strokeStyle = S.accent;
      ctx.stroke();
    }
  }
}

export function renderSchematicCanvas(canvas: HTMLCanvasElement, state: SchematicRenderState) {
  const { width, height, viewport: vp } = state;
  if (width <= 0 || height <= 0) return;

  const dpr = window.devicePixelRatio || 1;
  const pw = Math.round(width * dpr);
  const ph = Math.round(height * dpr);
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width = pw;
    canvas.height = ph;
  }
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) return;

  const scale = vp.scale;
  const pad = 2 / scale;
  const view: ViewBounds = {
    minX: -vp.x / scale - pad,
    minY: -vp.y / scale - pad,
    maxX: (-vp.x + width) / scale + pad,
    maxY: (-vp.y + height) / scale + pad,
  };

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = S.surface;
  ctx.fillRect(0, 0, pw, ph);
  ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * vp.x, dpr * vp.y);
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";

  const canEdit = state.isEditing && !state.spacePressed;
  const widgetById = new Map(state.widgets.map((w) => [w.id, w]));
  const rectCache = new Map<string, Rect>();
  const getRect = (id: string): Rect | null => {
    let r = rectCache.get(id);
    if (r) return r;
    const w = widgetById.get(id);
    if (!w) return null;
    r = resolveWidgetRenderRect(w, state);
    rectCache.set(id, r);
    return r;
  };
  const getRadius = (id: string) => getWidgetPortRadius(widgetById.get(id));
  const getDefaultT = (id: string, side: ConnectionSide) => getWidgetDefaultPortT(widgetById.get(id), side);

  const singleConn = drawConnections(ctx, state, view, canEdit);
  const drawOrder = state.isEditing && state.elevateSelected && state.selectedIds.size > 0
    ? reorderItems(state.widgets, state.selectedIds, "front")
    : state.widgets;
  for (const w of drawOrder) drawWidget(ctx, w, getRect(w.id)!, state, view);
  drawEditOverlays(ctx, state, view, canEdit, getRect, getRadius, getDefaultT, singleConn);
}
