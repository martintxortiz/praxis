import { clamp } from "../../../lib/values.ts";
import { channelHistory } from "../../channels/history.ts";
import { formatTelemetry, telemetry } from "../../channels/telemetry.ts";
import { channelUnits } from "../../channels/units.ts";
import { choice, color, flag, list, number, readFields, text, type ValuesOf } from "../model/fields.ts";
import { pointInRect, type Rect } from "../model/geometry.ts";
import { COLORS, LIMITS, type SizePreset } from "../model/style.ts";
import { textWidth } from "../model/text.ts";
import { cardMetrics, drawCard, scaled, titledCardFields } from "./card.ts";
import { defineWidget } from "./definition.ts";
import type { Painter } from "./painter.ts";
import { CURVES, drawPlot, sampleAt, type PlacedPlot, type PlotCurve } from "./plot.ts";
import { fixedRange } from "./plot-scale.ts";
import { isStale, sourceFields, staleMs } from "./source.ts";

/**
 * Colours of new curves, in this order, which keeps neighbours apart for people who are colour blind too.
 * There is no amber or red, which mean caution and warning on a flight display and in the event bar.
 * The first is brighter than the accent colour, which is too dark for a thin line on a card.
 */
const CURVE_COLORS = ["#6b9bff", "#58a92c", "#d060b8", "#7d8f1c", "#8a5fe2", "#00a59b", "#4b7fd0"] as const;
/** With more, there would be no colours left that are easy to tell apart. */
export const MAX_CURVES = CURVE_COLORS.length;
/** Hidden curves in the legend. */
const HIDDEN_COLOR = "#5a5a5a";
/** Behind the legend. The lines below it stay visible a little. */
const LEGEND_COLOR = "#292929e6";
/** The legend keeps room for this many characters of each value, so that it keeps its width while the values change. */
const VALUE_LENGTH = 7;
/** A longer unit goes in the legend, because on the axis it would take too much room from the plot. */
const MAX_AXIS_UNIT = 5;
const SECOND = 1000;
const MINUTE = 60 * SECOND;
/** How far back a chart can go, in milliseconds. */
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
  /** Shown instead of the key of the channel. */
  name: text(),
  lineColor: color(CURVE_COLORS[0]),
  lineWidth: number(1.5, LIMITS.lineWidth, 2),
  curve: choice(CURVES, "linear"),
  /** A hidden curve stays in the legend and keeps its samples, so that it is complete when it is shown again. */
  isVisible: flag(true),
};
export type ChartCurve = ValuesOf<typeof curveFields>;

/** Adds a curve without a channel, in the first colour that is not used yet. */
export function withNewCurve(curves: readonly ChartCurve[]): readonly ChartCurve[] {
  if (curves.length >= MAX_CURVES) return curves;
  const lineColor = CURVE_COLORS.find((candidate) => curves.every((curve) => curve.lineColor !== candidate));
  return [...curves, readFields(curveFields, { lineColor })];
}

/** Adds a curve for each channel that has none yet, for as long as there is room. Curves without a channel are used first. */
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

/** What a chart without a label is called. */
export const defaultTitle = ([first, ...others]: readonly ChartCurve[]) => (others.length === 0 && first.channel ? curveName(first) : "Chart");

/** Lines of the recent values of telemetry channels, which move along with the time. */
export const chartWidget = defineWidget({
  kind: "chart",
  name: "Chart",
  folder: "Telemetry",
  fields: {
    ...titledCardFields,
    /** Without it, the legend only appears while the user points at the chart. */
    showLegend: flag(true),
    width: number(360, LIMITS.widgetSize),
    height: number(200, LIMITS.widgetSize),
    timeRange: choice(Object.keys(TIME_RANGES) as TimeRange[], "1m"),
    /** A fixed scale goes from `minValue` to `maxValue`. */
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
      painter.text(title, { ...row, x: rect.x + padX, width: Math.max(0, rect.width - padX * 2), color: COLORS.text });
      if (limits) painter.text(`[${limits.join(" to ")}${unit}]`, { ...row, x: rangeX, width: Math.max(0, right - rangeX), color: COLORS.muted });
    }

    const visible = w.curves.filter(({ isVisible }) => isVisible);
    const plotted = visible.flatMap((curve): PlottedCurve[] => {
      const history = curve.channel ? channelHistory.get(curve.channel, TIME_RANGES[w.timeRange]) : undefined;
      if (!history?.values.some((value) => value !== null)) return [];
      // Samples of a long time range are further apart than they were measured, by almost two steps at most.
      const maxGap = Math.max(staleMs(curve), history.step * 2);
      return [{ history, lineColor: curve.lineColor, lineWidth: curve.lineWidth, curve: curve.curve, maxGap, source: curve }];
    });
    let reading: Reading | null = null;
    if (plotted.length > 0) {
      const plot = drawPlot(painter, w.id, plotted, area, { limits, unit, padX, fontSize: axisFontSize(w.size) });
      if (plot) reading = drawPointer(painter, plotted, plot, w.size);
    } else {
      const text = visible.length === 0 ? "All curves hidden" : visible.some(({ channel }) => channel) ? "No data" : "No channel";
      painter.text(text, { ...area, y: area.y + (area.height - titleSize) / 2, size: titleSize, color: COLORS.muted, align: "center" });
    }
    if (w.showLegend || reading) drawLegend(painter, w, rect, reading);
  },

  /** Pressing a curve in the legend shows or hides it. */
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

/** The value of each curve at the time that the user points to. */
type Reading = ReadonlyMap<ChartCurve, string>;

const axisFontSize = (size: SizePreset) => scaled(10, size);

/** The plot with its axes. */
function plotArea({ size, showLabel }: ChartLook, rect: Rect): Rect {
  const { padY, titleHeight } = cardMetrics(size);
  const top = showLabel ? padY + titleHeight : 0;
  return { x: rect.x, y: rect.y + top, width: rect.width, height: Math.max(0, rect.height - top) };
}

/** "%" directly follows its number, other units after a space. */
const unitSuffix = (unit: string) => (unit && unit !== "%" ? ` ${unit}` : unit);

/** What to write behind the values of the axis: the unit, when all curves have the same one. Otherwise the legend shows the units. */
function axisUnit(curves: readonly ChartCurve[]): string {
  const units = new Set(curves.flatMap(({ channel }) => (channel ? [channelUnits.get(channel)] : [])));
  const [unit = ""] = units;
  return units.size === 1 && unit.length <= MAX_AXIS_UNIT ? unitSuffix(unit) : "";
}

/** Where each curve is in the legend, in the top left corner of the plot. The last row says how many did not fit. */
function legendRows(w: ChartLook, rect: Rect): readonly Rect[] {
  const { size, curves } = w;
  const fontSize = axisFontSize(size);
  const { padX } = cardMetrics(size);
  const area = plotArea(w, rect);
  const height = scaled(17, size);
  // The plot has room for half a label above it, and for the times below it.
  const count = clamp(Math.floor((area.height - fontSize * 3) / height), 1, curves.length);
  const names = Math.max(...curves.map((curve) => curveName(curve).length));
  const units = axisUnit(curves) ? 0 : Math.max(...curves.map(({ channel }) => unitSuffix(channelUnits.get(channel)).length));
  const width = Math.min(rect.width - padX * 2, height * 1.5 + textWidth("0".repeat(names + 1 + VALUE_LENGTH + units), fontSize));
  return Array.from({ length: count }, (_, index) => ({ x: rect.x + padX, y: area.y + fontSize + index * height, width, height }));
}

/** How many curves have a row of their own. */
function namedCount(w: ChartLook, rect: Rect): number {
  const rows = legendRows(w, rect).length;
  return rows < w.curves.length ? rows - 1 : rows;
}

/** Name and value of every curve, on one panel in the plot. Values are the live ones, unless there is a reading. */
function drawLegend(painter: Painter, w: ChartLook, rect: Rect, reading: Reading | null) {
  const { curves, size } = w;
  const rows = legendRows(w, rect);
  const fontSize = axisFontSize(size);
  const hasUnits = axisUnit(curves) === "";
  const named = namedCount(w, rect);
  painter.fillRect({ ...rows[0], height: rows[0].height * rows.length }, 0, LEGEND_COLOR);
  rows.forEach(({ x, y, width, height }, index) => {
    const pad = (height - fontSize) / 2;
    const line = { y: y + pad, size: fontSize };
    if (index === named) {
      painter.text(named === 0 ? `${curves.length} curves` : `+${curves.length - named} more`, {
        ...line,
        x: x + pad,
        width: width - pad * 2,
        color: COLORS.muted,
      });
      return;
    }
    const curve = curves[index];
    const { channel, isVisible, lineColor } = curve;
    const number = reading ? (reading.get(curve) ?? formatTelemetry(null)) : formatTelemetry(channel ? telemetry.latest(channel) : null);
    const value = hasUnits ? number + unitSuffix(channelUnits.get(channel)) : number;
    const color = !reading && isStale(curve) ? COLORS.stale : isVisible ? COLORS.text : HIDDEN_COLOR;
    const nameX = x + pad + fontSize * 1.5;
    const nameWidth = Math.max(0, x + width - pad - nameX - textWidth(` ${value}`, fontSize));
    painter.fillRect({ x: x + pad, y: y + pad, width: fontSize, height: fontSize }, 0, isVisible ? lineColor : HIDDEN_COLOR);
    painter.text(curveName(curve), { ...line, x: nameX, width: nameWidth, color: isVisible ? COLORS.title : HIDDEN_COLOR });
    painter.text(value, { ...line, x: x + pad, width: width - pad * 2, color, align: "right" });
  });
}

/** Marks the time that the user points to, and returns the values at that time. */
function drawPointer(painter: Painter, curves: readonly PlottedCurve[], plot: PlacedPlot, size: SizePreset): Reading | null {
  const { ctx, pointer, scale } = painter;
  const { inside, timeAt, xOf, yOf, decimals } = plot;
  if (!pointer || !pointInRect(pointer, inside)) return null;
  const time = timeAt(pointer.x);
  const bottom = inside.y + inside.height;
  const reading = new Map<ChartCurve, string>();

  painter.fillRect({ x: pointer.x, y: inside.y, width: 1 / scale, height: inside.height }, 0, COLORS.muted);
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

  // The time takes the place of the labels of the axis behind it.
  const fontSize = axisFontSize(size);
  const text = new Date(time).toISOString().slice(11, 23);
  const width = textWidth(text, fontSize) + fontSize;
  const x = clamp(pointer.x - width / 2, inside.x, Math.max(inside.x, inside.x + inside.width - width));
  painter.fillRect({ x, y: bottom + fontSize * 0.3, width, height: fontSize * 1.6 }, 0, LEGEND_COLOR.slice(0, 7));
  painter.text(text, { x, y: bottom + fontSize * 0.6, width, size: fontSize, color: COLORS.text, align: "center" });
  return reading;
}

function minSizeOf({ size }: { readonly size: SizePreset }) {
  return { width: scaled(160, size), height: scaled(96, size) };
}
