import { clamp } from "../../../lib/values.ts";
import { channelHistory } from "../../channels/history.ts";
import { formatTelemetry, telemetry } from "../../channels/telemetry.ts";
import { channelUnits } from "../../channels/units.ts";
import { choice, color, flag, list, number, readFields, text, type ValuesOf } from "../model/fields.ts";
import { pointInRect, type Rect } from "../model/geometry.ts";
import { LIMITS, canvasColors, type SizePreset } from "../model/style.ts";
import { textWidth } from "../model/text.ts";
import { cardMetrics, drawCard, scaled, titledCardFields } from "./card.ts";
import { defineWidget } from "./definition.ts";
import type { Painter } from "./painter.ts";
import { CURVES, drawPlot, sampleAt, type PlacedPlot, type PlotCurve } from "./plot.ts";
import { fixedRange } from "./plot-scale.ts";
import { isStale, sourceFields, staleMs } from "./source.ts";

const CURVE_COLORS = ["#6b9bff", "#58a92c", "#d060b8", "#7d8f1c", "#8a5fe2", "#00a59b", "#4b7fd0"] as const;
export const MAX_CURVES = CURVE_COLORS.length;
const VALUE_LENGTH = 7;
const MAX_AXIS_UNIT = 5;
const SECOND = 1000;
const MINUTE = 60 * SECOND;
export const TIME_RANGES = {
  "10s": 10 * SECOND,
  "30s": 30 * SECOND,
  "1m": MINUTE,
  "5m": 5 * MINUTE,
  "15m": 15 * MINUTE,
  "1h": 60 * MINUTE,
} as const;
export type TimeRange = keyof typeof TIME_RANGES;

export const SCALES = ["auto", "fixed"] as const;

const curveFields = {
  ...sourceFields,
  name: text(),
  lineColor: color(CURVE_COLORS[0]),
  lineWidth: number(1.5, LIMITS.lineWidth, 2),
  curve: choice(CURVES, "linear"),
  isVisible: flag(true),
};
export type ChartCurve = ValuesOf<typeof curveFields>;

export function withNewCurve(curves: readonly ChartCurve[]): readonly ChartCurve[] {
  if (curves.length >= MAX_CURVES) return curves;
  const lineColor = CURVE_COLORS.find((candidate) => curves.every((curve) => curve.lineColor !== candidate));
  return [...curves, readFields(curveFields, { lineColor })];
}

export function withChannels(
  curves: readonly ChartCurve[],
  channels: readonly { readonly key: string; readonly name: string }[],
): readonly ChartCurve[] {
  let next = curves;
  for (const { key, name } of channels) {
    if (next.some(({ channel }) => channel === key)) continue;
    if (next.every(({ channel }) => channel)) next = withNewCurve(next);
    const free = next.findIndex(({ channel }) => !channel);
    next = next.map((curve, i) => (i === free ? { ...curve, channel: key, name } : curve));
  }
  return next;
}

export const curveName = ({ name, channel }: ChartCurve) => name || channel || "No channel";

export const defaultTitle = ([first, ...others]: readonly ChartCurve[]) => (others.length === 0 && first.channel ? curveName(first) : "Chart");

export const chartWidget = defineWidget({
  kind: "chart",
  name: "Chart",
  folder: "Telemetry",
  fields: {
    ...titledCardFields,
    showLegend: flag(true),
    width: number(360, LIMITS.widgetSize),
    height: number(200, LIMITS.widgetSize),
    timeRange: choice(Object.keys(TIME_RANGES) as TimeRange[], "1m"),
    valueScale: choice(SCALES, "auto"),
    minValue: number(0, LIMITS.channelValue, 6),
    maxValue: number(100, LIMITS.channelValue, 6),
    curves: list(curveFields, MAX_CURVES),
  },

  contentSize: ({ width, height }) => ({ width, height }),
  minSize: minSizeOf,
  afterEdit(_, after) {
    const min = minSizeOf(after);
    return { width: Math.max(min.width, after.width), height: Math.max(min.height, after.height) };
  },

  draw(painter, w, rect) {
    const colors = canvasColors();
    drawCard(painter, w, rect);
    const { padX, padY, titleSize } = cardMetrics(w.size);
    const area = plotArea(w, rect);
    const unit = axisUnit(w.curves);
    const limits = w.valueScale === "fixed" ? fixedRange(w.minValue, w.maxValue) : null;
    if (w.showLabel) {
      const title = w.label || defaultTitle(w.curves);
      const row = { y: rect.y + padY, size: titleSize };
      const right = rect.x + rect.width - padX;
      const rangeX = rect.x + padX + textWidth(`${title} `, titleSize);
      painter.text(title, { ...row, x: rect.x + padX, width: Math.max(0, rect.width - padX * 2), color: colors.text });
      if (limits) painter.text(`[${limits.join(" to ")}${unit}]`, { ...row, x: rangeX, width: Math.max(0, right - rangeX), color: colors.muted });
    }

    const visible = w.curves.filter(({ isVisible }) => isVisible);
    const plotted = visible.flatMap((curve): PlottedCurve[] => {
      const history = curve.channel ? channelHistory.get(curve.channel, TIME_RANGES[w.timeRange]) : undefined;
      if (!history?.values.some((value) => value !== null)) return [];
      const maxGap = Math.max(staleMs(curve), history.step * 2);
      return [{ history, lineColor: curve.lineColor, lineWidth: curve.lineWidth, curve: curve.curve, maxGap, source: curve }];
    });
    let reading: Reading | null = null;
    if (plotted.length > 0) {
      const plot = drawPlot(painter, w.id, plotted, area, { limits, unit, padX, fontSize: axisFontSize(w.size) });
      if (plot) reading = drawPointer(painter, plotted, plot, w.size);
    } else {
      const text = visible.length === 0 ? "All curves hidden" : visible.some(({ channel }) => channel) ? "No data" : "No channel";
      painter.text(text, { ...area, y: area.y + (area.height - titleSize) / 2, size: titleSize, color: colors.muted, align: "center" });
    }
    if (w.showLegend || reading) drawLegend(painter, w, rect, reading);
  },

  controls: (w, rect) =>
    (w.showLegend ? legendRows(w, rect) : []).slice(0, namedCount(w, rect)).map((row, index) => ({
      label: curveName(w.curves[index]),
      isOn: w.curves[index].isVisible,
      rect: row,
      change: { curves: w.curves.map((curve, i) => (i === index ? { ...curve, isVisible: !curve.isVisible } : curve)) },
    })),
});

interface ChartLook {
  readonly size: SizePreset;
  readonly showLabel: boolean;
  readonly curves: readonly ChartCurve[];
}

type PlottedCurve = PlotCurve & { readonly source: ChartCurve };

type Reading = ReadonlyMap<ChartCurve, string>;

const axisFontSize = (size: SizePreset) => scaled(10, size);

function plotArea({ size, showLabel }: ChartLook, rect: Rect): Rect {
  const { padY, titleHeight } = cardMetrics(size);
  const top = showLabel ? padY + titleHeight : 0;
  return { x: rect.x, y: rect.y + top, width: rect.width, height: Math.max(0, rect.height - top) };
}

const unitSuffix = (unit: string) => (unit && unit !== "%" ? ` ${unit}` : unit);

function axisUnit(curves: readonly ChartCurve[]): string {
  const units = new Set(curves.flatMap(({ channel }) => (channel ? [channelUnits.get(channel)] : [])));
  const [unit = ""] = units;
  return units.size === 1 && unit.length <= MAX_AXIS_UNIT ? unitSuffix(unit) : "";
}

function legendRows(w: ChartLook, rect: Rect): readonly Rect[] {
  const { size, curves } = w;
  const fontSize = axisFontSize(size);
  const { padX } = cardMetrics(size);
  const area = plotArea(w, rect);
  const height = scaled(17, size);
  const count = clamp(Math.floor((area.height - fontSize * 3) / height), 1, curves.length);
  const names = Math.max(...curves.map((curve) => curveName(curve).length));
  const units = axisUnit(curves) ? 0 : Math.max(...curves.map(({ channel }) => unitSuffix(channelUnits.get(channel)).length));
  const width = Math.min(rect.width - padX * 2, height * 1.5 + textWidth("0".repeat(names + 1 + VALUE_LENGTH + units), fontSize));
  return Array.from({ length: count }, (_, index) => ({ x: rect.x + padX, y: area.y + fontSize + index * height, width, height }));
}

function namedCount(w: ChartLook, rect: Rect): number {
  const rows = legendRows(w, rect).length;
  return rows < w.curves.length ? rows - 1 : rows;
}

function drawLegend(painter: Painter, w: ChartLook, rect: Rect, reading: Reading | null) {
  const colors = canvasColors();
  const { curves, size } = w;
  const rows = legendRows(w, rect);
  const fontSize = axisFontSize(size);
  const hasUnits = axisUnit(curves) === "";
  const named = namedCount(w, rect);
  painter.fillRect({ ...rows[0], height: rows[0].height * rows.length }, 0, colors.legend);
  rows.forEach(({ x, y, width, height }, index) => {
    const pad = (height - fontSize) / 2;
    const line = { y: y + pad, size: fontSize };
    if (index === named) {
      painter.text(named === 0 ? `${curves.length} curves` : `+${curves.length - named} more`, {
        ...line,
        x: x + pad,
        width: width - pad * 2,
        color: colors.muted,
      });
      return;
    }
    const curve = curves[index];
    const { channel, isVisible, lineColor } = curve;
    const number = reading ? (reading.get(curve) ?? formatTelemetry(null)) : formatTelemetry(channel ? telemetry.latest(channel) : null);
    const value = hasUnits ? number + unitSuffix(channelUnits.get(channel)) : number;
    const color = !reading && isStale(curve) ? colors.stale : isVisible ? colors.text : colors.hidden;
    const nameX = x + pad + fontSize * 1.5;
    const nameWidth = Math.max(0, x + width - pad - nameX - textWidth(` ${value}`, fontSize));
    painter.fillRect({ x: x + pad, y: y + pad, width: fontSize, height: fontSize }, 0, isVisible ? lineColor : colors.hidden);
    painter.text(curveName(curve), { ...line, x: nameX, width: nameWidth, color: isVisible ? colors.title : colors.hidden });
    painter.text(value, { ...line, x: x + pad, width: width - pad * 2, color, align: "right" });
  });
}

function drawPointer(painter: Painter, curves: readonly PlottedCurve[], plot: PlacedPlot, size: SizePreset): Reading | null {
  const colors = canvasColors();
  const { ctx, pointer, scale } = painter;
  const { inside, timeAt, xOf, yOf, decimals } = plot;
  if (!pointer || !pointInRect(pointer, inside)) return null;
  const time = timeAt(pointer.x);
  const bottom = inside.y + inside.height;
  const reading = new Map<ChartCurve, string>();

  painter.fillRect({ x: pointer.x, y: inside.y, width: 1 / scale, height: inside.height }, 0, colors.muted);
  ctx.save();
  ctx.beginPath();
  ctx.rect(inside.x, inside.y, inside.width, inside.height);
  ctx.clip();
  for (const { history, maxGap, source } of curves) {
    const sample = sampleAt(history, time, maxGap);
    reading.set(source, formatTelemetry(sample?.value, decimals));
    if (sample) painter.dot({ x: xOf(sample.time), y: yOf(sample.value) }, source.lineWidth / 2 + 1.5, source.lineColor);
  }
  ctx.restore();

  const fontSize = axisFontSize(size);
  const text = new Date(time).toISOString().slice(11, 23);
  const width = textWidth(text, fontSize) + fontSize;
  const x = clamp(pointer.x - width / 2, inside.x, Math.max(inside.x, inside.x + inside.width - width));
  painter.fillRect({ x, y: bottom + fontSize * 0.3, width, height: fontSize * 1.6 }, 0, colors.legend.slice(0, 7));
  painter.text(text, { x, y: bottom + fontSize * 0.6, width, size: fontSize, color: colors.text, align: "center" });
  return reading;
}

function minSizeOf({ size }: { readonly size: SizePreset }) {
  return { width: scaled(160, size), height: scaled(96, size) };
}
