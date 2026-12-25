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
  getWidgetSequenceSubtitle,
  getWidgetShowLabel,
  getWidgetToggleLeft,
  getWidgetToggleRight,
  type LabelDirection,
  type Point,
  type Rect,
  type SchematicAssetWidget,
  type SchematicConnection,
  type SchematicWidget,
  type SequenceState,
  type ToggleSide,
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

export function getToggleMetrics(size: ValueSizePreset = DEFAULTS.valueSize) {
  const m = CARD_METRICS[size];
  const k = m.scale;
  const paddingX = Math.max(4, Math.round(7 * k));
  const paddingY = Math.max(4, Math.round(6 * k));
  const contentGap = Math.max(3, Math.round(4 * k));
  const optFontSize = Math.max(8, Math.round(13 * k));
  const optPadX = Math.max(4, Math.round(7 * k));
  const trackPad = 0;
  const pillHeight = Math.max(16, Math.round(22 * k));
  const trackHeight = pillHeight;
  const minHalfWidth = Math.max(28, Math.round(36 * k));
  return {
    ...m,
    paddingX,
    paddingY,
    contentGap,
    optFontSize,
    optPadX,
    trackPad,
    pillHeight,
    trackHeight,
    minHalfWidth,
    minHeight: paddingY * 2 + m.titleHeight + contentGap + trackHeight,
    compactMinHeight: trackHeight,
    minWidth: minHalfWidth * 2 + trackPad * 2 + paddingX * 2,
    compactMinWidth: minHalfWidth * 2 + trackPad * 2,
  };
}

export function measureToggleSize({
  label = "",
  leftLabel = DEFAULTS.toggleLeftLabel,
  rightLabel = DEFAULTS.toggleRightLabel,
  width,
  height,
  showLabel = true,
  size = DEFAULTS.valueSize,
}: {
  label?: string;
  leftLabel?: string;
  rightLabel?: string;
  width?: number;
  height?: number;
  showLabel?: boolean;
  size?: ValueSizePreset;
}): { width: number; height: number } {
  const m = getToggleMetrics(size);
  const leftW = Math.ceil(measureMonoWidth(leftLabel, m.optFontSize));
  const rightW = Math.ceil(measureMonoWidth(rightLabel, m.optFontSize));
  const halfW = Math.max(m.minHalfWidth, Math.max(leftW, rightW) + m.optPadX * 2);
  const trackW = halfW * 2 + m.trackPad * 2;
  if (!showLabel) {
    return {
      width: width ?? trackW,
      height: height ?? m.compactMinHeight,
    };
  }
  const titleW = Math.ceil(measureMonoWidth(label, m.titleFontSize)) + 2;
  return {
    width: width ?? Math.max(trackW, titleW) + m.paddingX * 2,
    height: height ?? m.minHeight,
  };
}

export function getToggleButtonRects(
  rect: Rect,
  { showLabel = true, size = DEFAULTS.valueSize }: { showLabel?: boolean; size?: ValueSizePreset } = {},
): { track: Rect; buttons: { side: ToggleSide; rect: Rect }[] } {
  const m = getToggleMetrics(size);
  const track: Rect = showLabel
    ? {
        x: rect.x + m.paddingX,
        y: rect.y + m.paddingY + m.titleHeight + m.contentGap,
        width: Math.max(0, rect.width - m.paddingX * 2),
        height: Math.max(0, rect.height - m.paddingY * 2 - m.titleHeight - m.contentGap),
      }
    : { ...rect };
  if (track.width <= 0 || track.height <= 0) {
    return { track, buttons: [] };
  }
  const pillW = track.width / 2;
  return {
    track,
    buttons: [
      { side: "left", rect: { x: track.x, y: track.y, width: pillW, height: track.height } },
      { side: "right", rect: { x: track.x + pillW, y: track.y, width: pillW, height: track.height } },
    ],
  };
}

export function hitTestToggleButton(
  rect: Rect,
  world: Point,
  options?: { showLabel?: boolean; size?: ValueSizePreset },
): ToggleSide | null {
  for (const btn of getToggleButtonRects(rect, options).buttons) {
    if (
      world.x >= btn.rect.x &&
      world.x <= btn.rect.x + btn.rect.width &&
      world.y >= btn.rect.y &&
      world.y <= btn.rect.y + btn.rect.height
    ) {
      return btn.side;
    }
  }
  return null;
}

export function getSequenceMetrics(size: ValueSizePreset = DEFAULTS.valueSize) {
  const m = CARD_METRICS[size];
  const k = m.scale;
  const paddingX = Math.max(6, Math.round(10 * k));
  const paddingY = Math.max(5, Math.round(7 * k));
  const rowGap = Math.max(3, Math.round(4 * k));
  const nameFontSize = Math.max(10, Math.round(14 * k));
  const nameHeight = Math.max(12, Math.round(16 * k));
  const linkSize = Math.max(9, Math.round(nameFontSize * 0.85));
  const linkGap = Math.max(4, Math.round(6 * k));
  const btnSize = Math.max(18, Math.round(24 * k));
  const btnGap = Math.max(3, Math.round(4 * k));
  const controlsGap = Math.max(8, Math.round(14 * k));
  const controlsWidth = btnSize * 3 + btnGap * 2;
  return {
    ...m,
    paddingX,
    paddingY,
    rowGap,
    nameFontSize,
    nameHeight,
    linkSize,
    linkGap,
    btnSize,
    btnGap,
    controlsGap,
    controlsWidth,
    minWidth: paddingX * 2 + linkSize + linkGap + Math.round(44 * k) + controlsGap + controlsWidth,
    minHeight: Math.max(paddingY * 2 + m.titleHeight + rowGap + nameHeight, paddingY * 2 + btnSize),
    compactMinHeight: paddingY * 2 + btnSize,
  };
}

export function measureSequenceSize({
  label = DEFAULTS.sequenceLabel,
  subtitle = DEFAULTS.sequenceSubtitle,
  width,
  height,
  showLabel = true,
  size = DEFAULTS.valueSize,
}: {
  label?: string;
  subtitle?: string;
  width?: number;
  height?: number;
  showLabel?: boolean;
  size?: ValueSizePreset;
}): { width: number; height: number } {
  const m = getSequenceMetrics(size);
  const nameW = m.linkSize + m.linkGap + Math.ceil(measureMonoWidth(label, m.nameFontSize)) + 2;
  const subW = showLabel ? Math.ceil(measureMonoWidth(subtitle, m.titleFontSize)) + 2 : 0;
  const textW = Math.max(nameW, subW);
  return {
    width: width ?? Math.max(m.minWidth, m.paddingX * 2 + textW + m.controlsGap + m.controlsWidth),
    height: height ?? (showLabel ? m.minHeight : m.compactMinHeight),
  };
}

export function getSequenceButtonRects(
  rect: Rect,
  size: ValueSizePreset = DEFAULTS.valueSize,
): { action: SequenceState; rect: Rect }[] {
  const m = getSequenceMetrics(size);
  const btnSize = Math.min(m.btnSize, Math.max(12, rect.height - m.paddingY * 2));
  const btnGap = m.btnGap;
  const totalW = btnSize * 3 + btnGap * 2;
  const startX = rect.x + rect.width - m.paddingX - totalW;
  const y = rect.y + (rect.height - btnSize) / 2;
  return [
    { action: "paused", rect: { x: startX, y, width: btnSize, height: btnSize } },
    { action: "running", rect: { x: startX + btnSize + btnGap, y, width: btnSize, height: btnSize } },
    { action: "stopped", rect: { x: startX + (btnSize + btnGap) * 2, y, width: btnSize, height: btnSize } },
  ];
}

export function hitTestSequenceButton(
  rect: Rect,
  world: Point,
  size: ValueSizePreset = DEFAULTS.valueSize,
): SequenceState | null {
  for (const btn of getSequenceButtonRects(rect, size)) {
    if (
      world.x >= btn.rect.x &&
      world.x <= btn.rect.x + btn.rect.width &&
      world.y >= btn.rect.y &&
      world.y <= btn.rect.y + btn.rect.height
    ) {
      return btn.action;
    }
  }
  return null;
}

export function getWidgetMinSize(widget: SchematicWidget): { minWidth: number; minHeight: number } {
  if (widget.kind === "asset") return { minWidth: LIMITS.assetMinSize, minHeight: LIMITS.assetMinSize };
  if (widget.kind === "toggle") {
    const m = getToggleMetrics(widget.size);
    return widget.showLabel === false
      ? { minWidth: m.compactMinWidth, minHeight: m.compactMinHeight }
      : { minWidth: m.minWidth, minHeight: m.minHeight };
  }
  if (widget.kind === "sequence") {
    const m = getSequenceMetrics(widget.size);
    return { minWidth: m.minWidth, minHeight: widget.showLabel === false ? m.compactMinHeight : m.minHeight };
  }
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
  if (widget.kind === "toggle") {
    const size = measureToggleSize({
      label: widget.label ?? "Toggle",
      leftLabel: getWidgetToggleLeft(widget),
      rightLabel: getWidgetToggleRight(widget),
      width: widget.width,
      height: widget.height,
      showLabel: widget.showLabel !== false,
      size: widget.size,
    });
    return { x: widget.x, y: widget.y, ...size };
  }
  if (widget.kind === "sequence") {
    const size = measureSequenceSize({
      label: widget.label ?? DEFAULTS.sequenceLabel,
      subtitle: getWidgetSequenceSubtitle(widget),
      width: widget.width,
      height: widget.height,
      showLabel: widget.showLabel !== false,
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
