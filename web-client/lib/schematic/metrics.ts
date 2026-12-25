import { polylineMidpoint } from "./geometry.ts";
import {
  DEFAULTS,
  LIMITS,
  SCHEMATIC_STYLE,
  VALUE_SIZE_SCALE,
  WIDGET_COMPACT_MIN_WIDTH,
  getConnectionLabelSize,
  getConnectionShowLabel,
  getWidgetLabelSize,
  getWidgetShowLabel,
  type LabelDirection,
  type Point,
  type Rect,
  type SchematicAssetWidget,
  type SchematicConnection,
  type SchematicWidget,
  type ValueSizePreset,
} from "./types.ts";

export interface FontMetrics {
  charWidth: number;
  baselineOffset: number;
}

export interface LabelBadgeLayout {
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  textX: number;
  baselineY: number;
  fontSize: number;
}

export const CHEVRON_DEPTH_RATIO = 0.4;
export const CHEVRON_MAX_WIDTH_RATIO = 0.35;

const LABEL_BADGE_GAP = 12;

let measureContext: CanvasRenderingContext2D | null = null;
const fontMetricsCache = new Map<number, FontMetrics>();

export function invalidateTextMetricsCache(): void {
  fontMetricsCache.clear();
}

/** Cached monospace advance width + vertically centered alphabetic baseline offset. */
export function getFontMetrics(fontSize: number): FontMetrics {
  let cached = fontMetricsCache.get(fontSize);
  if (cached) return cached;
  if (typeof document !== "undefined") {
    measureContext ??= document.createElement("canvas").getContext("2d");
  }
  if (!measureContext) {
    cached = { charWidth: fontSize * 0.6, baselineOffset: fontSize * 0.78 };
  } else {
    measureContext.font = `${fontSize}px ${SCHEMATIC_STYLE.fontFamily}`;
    const charWidth = measureContext.measureText("0123456789").width / 10;
    const m = measureContext.measureText("M");
    const ascent = m.fontBoundingBoxAscent ?? m.actualBoundingBoxAscent;
    const descent = m.fontBoundingBoxDescent ?? m.actualBoundingBoxDescent;
    cached = { charWidth, baselineOffset: (ascent - descent) / 2 + fontSize / 2 };
  }
  fontMetricsCache.set(fontSize, cached);
  return cached;
}

export function measureMonoWidth(text: string, fontSize: number): number {
  return text ? text.length * getFontMetrics(fontSize).charWidth : 0;
}

export function truncateMono(text: string, maxWidth: number, fontSize: number): string {
  if (!text || maxWidth <= 0) return "";
  const cw = getFontMetrics(fontSize).charWidth;
  if (text.length * cw <= maxWidth) return text;
  const maxChars = Math.floor(maxWidth / cw);
  if (maxChars <= 0) return "";
  return maxChars === 1 ? "…" : `${text.slice(0, maxChars - 1)}…`;
}

function buildCardMetrics(size: ValueSizePreset) {
  const k = VALUE_SIZE_SCALE[size];
  const s = SCHEMATIC_STYLE;
  const paddingX = Math.round(s.paddingX * k);
  const paddingY = Math.round(s.paddingY * k);
  const titleFontSize = Math.round(s.titleFontSize * k);
  const titleHeight = Math.round(s.titleHeight * k);
  const contentGap = Math.round(s.contentGap * k);
  const textFontSize = Math.round(s.textFontSize * k);
  const textHeight = Math.round(s.textHeight * k);
  const unitFontSize = Math.round(s.unitFontSize * k);
  const unitGap = Math.round(s.unitGap * k);
  return {
    scale: k,
    paddingX,
    paddingY,
    titleFontSize,
    titleHeight,
    contentGap,
    textFontSize,
    textHeight,
    unitFontSize,
    unitGap,
    minWidth: Math.round(s.minWidth * k),
    compactMinWidth: Math.round(WIDGET_COMPACT_MIN_WIDTH * k),
    minHeight: paddingY * 2 + titleHeight + contentGap + textHeight,
    compactMinHeight: paddingY * 2 + textHeight,
  };
}

const CARD_METRICS = {
  xs: buildCardMetrics("xs"),
  sm: buildCardMetrics("sm"),
  md: buildCardMetrics("md"),
  lg: buildCardMetrics("lg"),
  xl: buildCardMetrics("xl"),
} as const;

export function getCardMetrics(size: ValueSizePreset = DEFAULTS.valueSize) {
  return CARD_METRICS[size];
}

export function measureWidgetSize({
  title,
  text = "",
  unit = "",
  width,
  height,
  showLabel = true,
  size = DEFAULTS.valueSize,
}: {
  title: string;
  text?: string;
  unit?: string;
  width?: number;
  height?: number;
  showLabel?: boolean;
  size?: ValueSizePreset;
}): { width: number; height: number } {
  const m = CARD_METRICS[size];
  const titleW = showLabel ? measureMonoWidth(title, m.titleFontSize) : 0;
  const textW = measureMonoWidth(text, m.textFontSize);
  const unitW = unit ? measureMonoWidth(unit, m.unitFontSize) : 0;
  const contentW = Math.ceil(Math.max(titleW, unit ? textW + m.unitGap + unitW : textW)) + 2;
  return {
    width: width ?? Math.max(showLabel ? m.minWidth : m.compactMinWidth, contentW + m.paddingX * 2),
    height: height ?? (showLabel ? m.minHeight : m.compactMinHeight),
  };
}

export function getChevronDepth(width: number, height: number): number {
  return Math.min(height * CHEVRON_DEPTH_RATIO, width * CHEVRON_MAX_WIDTH_RATIO);
}

export function getLabelHorizontalInsets(
  width: number,
  height: number,
  direction: LabelDirection,
  paddingX: number,
): { left: number; right: number } {
  if (direction === "center") return { left: paddingX, right: paddingX };
  const depth = getChevronDepth(width, height);
  const pad = Math.max(4, Math.round(paddingX * 0.75));
  const tail = Math.round(depth + pad);
  const tip = Math.round(depth * 0.5 + pad);
  return direction === "right" ? { left: tail, right: tip } : { left: tip, right: tail };
}

export function measureLabelSize({
  text = "Label",
  width,
  height,
  direction = DEFAULTS.labelDirection,
  size = DEFAULTS.valueSize,
}: {
  text?: string;
  width?: number;
  height?: number;
  direction?: LabelDirection;
  size?: ValueSizePreset;
}): { width: number; height: number } {
  const m = CARD_METRICS[size];
  const resolvedH = height ?? m.compactMinHeight;
  if (width !== undefined) return { width, height: resolvedH };
  const textW = Math.ceil(measureMonoWidth(text, m.textFontSize)) + 2;
  if (direction === "center") {
    return { width: Math.max(m.compactMinWidth, textW + m.paddingX * 2), height: resolvedH };
  }
  const depth = resolvedH * CHEVRON_DEPTH_RATIO;
  const pad = Math.max(4, Math.round(m.paddingX * 0.75));
  return {
    width: Math.max(m.compactMinWidth, textW + Math.round(depth + pad) + Math.round(depth * 0.5 + pad)),
    height: resolvedH,
  };
}

export function getWidgetMinSize(widget: SchematicWidget): { minWidth: number; minHeight: number } {
  if (widget.kind === "asset") return { minWidth: LIMITS.assetMinSize, minHeight: LIMITS.assetMinSize };
  const m = getCardMetrics(widget.size);
  return widget.kind === "label" || widget.showLabel === false
    ? { minWidth: m.compactMinWidth, minHeight: m.compactMinHeight }
    : { minWidth: m.minWidth, minHeight: m.minHeight };
}

export function measureWidgetRect(widget: SchematicWidget, text = ""): Rect {
  if (widget.kind === "asset") {
    return { x: widget.x, y: widget.y, width: widget.width, height: widget.height };
  }
  if (widget.kind === "label") {
    const size = measureLabelSize({
      text: widget.label ?? "Label",
      width: widget.width,
      height: widget.height,
      direction: widget.direction,
      size: widget.size,
    });
    return { x: widget.x, y: widget.y, ...size };
  }
  const size = measureWidgetSize({
    title: widget.title ?? (widget.channel || "Value"),
    text,
    unit: widget.unit,
    width: widget.width,
    height: widget.height,
    showLabel: widget.showLabel !== false,
    size: widget.size,
  });
  return { x: widget.x, y: widget.y, ...size };
}

function buildBadge(
  text: string,
  fontSize: number,
  baseFontSize: number,
  baseLineHeight: number,
  basePadX: number,
  basePadY: number,
  place: (w: number, h: number) => Point,
): LabelBadgeLayout {
  const k = fontSize / baseFontSize;
  const padX = Math.max(4, Math.round(basePadX * k));
  const padY = Math.max(2, Math.round(basePadY * k));
  const metrics = getFontMetrics(fontSize);
  const width = Math.ceil(text.length * metrics.charWidth) + padX * 2;
  const height = Math.round(baseLineHeight * k) + padY * 2;
  const { x, y } = place(width, height);
  return { x, y, width, height, text, textX: x + padX, baselineY: y + padY + metrics.baselineOffset, fontSize };
}

export function layoutBoxLabelBadge(
  widget: SchematicAssetWidget,
  boxRect: Rect = { x: widget.x, y: widget.y, width: widget.width, height: widget.height },
): LabelBadgeLayout | null {
  const text = getWidgetShowLabel(widget) && widget.label ? widget.label.trim() : "";
  if (!text) return null;
  const pos = widget.labelPosition ?? DEFAULTS.labelPosition;
  return buildBadge(
    text,
    getWidgetLabelSize(widget),
    SCHEMATIC_STYLE.boxLabelFontSize,
    SCHEMATIC_STYLE.boxLabelHeight,
    10,
    5,
    (w, h) => ({
      x:
        pos === "left"
          ? boxRect.x - LABEL_BADGE_GAP - w
          : pos === "right"
            ? boxRect.x + boxRect.width + LABEL_BADGE_GAP
            : boxRect.x + (boxRect.width - w) / 2,
      y:
        pos === "top"
          ? boxRect.y - LABEL_BADGE_GAP - h
          : pos === "bottom"
            ? boxRect.y + boxRect.height + LABEL_BADGE_GAP
            : boxRect.y + (boxRect.height - h) / 2,
    }),
  );
}

export function layoutConnectionLabelBadge(
  connection: SchematicConnection,
  points: readonly Point[],
): LabelBadgeLayout | null {
  const text = getConnectionShowLabel(connection) && connection.label ? connection.label.trim() : "";
  const mid = text ? polylineMidpoint(points) : null;
  if (!text || !mid) return null;
  return buildBadge(
    text,
    getConnectionLabelSize(connection),
    SCHEMATIC_STYLE.connectionLabelFontSize,
    SCHEMATIC_STYLE.connectionLabelHeight,
    6,
    3,
    (w, h) => ({ x: mid.x - w / 2, y: mid.y - h / 2 }),
  );
}
