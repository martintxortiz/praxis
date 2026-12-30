import { clamp, parseDuration } from "../../../lib/values.ts";
import type { TimeSpan } from "../../channels/history.ts";
import { formatTelemetry, telemetry } from "../../channels/telemetry.ts";
import { channelTypes, channelUnits } from "../../channels/units.ts";
import { clockTime, momentLabel } from "../../timeline/labels.ts";
import { choice, color, flag, list, number, readFields, text, type ValuesOf } from "../model/fields.ts";
import { pointInRect, type Rect } from "../model/geometry.ts";
import { LIMITS, canvasColors, type SizePreset } from "../model/style.ts";
import { textWidth } from "../model/text.ts";
import { cardMetrics, drawCard, scaled, titledCardFields } from "./card.ts";
import { fixedSpan, isOpen, TIME_WINDOWS } from "./chart-time.ts";
import { defineWidget } from "./definition.ts";
import type { Painter } from "./painter.ts";
import { CURVES, drawPlot, sampleAt, type PlacedPlot, type PlotCurve } from "./plot.ts";
import { fixedRange } from "./plot-scale.ts";
import { isStale, sourceFields, staleMs } from "./source.ts";

const CURVE_COLORS = ["#6b9bff", "#58a92c", "#d060b8", "#7d8f1c", "#8a5fe2", "#00a59b", "#4b7fd0"] as const;
export const MAX_CURVES = CURVE_COLORS.length;
const VALUE_LENGTH = 7;
// The same for every size of text, so that charts of the same width have plots of the same width.
const PLOT_PAD_X = cardMetrics("md").padX;
const MAX_AXIS_UNIT = 5;
const FADED = "30";
const MEASURED = "33";
const TIME_RANGE = number(60, LIMITS.timeRange);
// In seconds. Charts that were saved before a range could be typed have a text, such as 5s.
const timeRange: typeof TIME_RANGE = {
  ...TIME_RANGE,
  read: (raw) => TIME_RANGE.read(typeof raw === "string" ? parseDuration(raw) : raw),
};

const SCALES = ["auto", "fixed"] as const;

const curveFields = {
  ...sourceFields,
  name: text(),
  lineColor: color(CURVE_COLORS[0]),
  lineWidth: number(1, LIMITS.lineWidth, 2),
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
    if (free === -1) break;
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
    timeWindow: choice(TIME_WINDOWS, "sliding"),
    timeRange,
    startTime: number(0, LIMITS.moment),
    endTime: number(0, LIMITS.moment),
    hasFixedTime: flag(false),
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

    const { chartTime, pointer } = painter;
    const rows = w.showLegend ? legendRows(w, rect, unit) : null;
    const pointedRow = rows && pointer ? rows.slice(0, namedCount(rows.length, w.curves.length)).findIndex((row) => pointInRect(pointer, row)) : -1;
    const ownRange = w.timeRange * 1000;
    const span = fixedSpan(w);
    const openSpan = span && isOpen(span) ? span : null;
    const isLive = chartTime.isLive && (!span || openSpan !== null);
    const historyOf = (channel: string) =>
      span ? chartTime.historyIn(w.id, channel, span) : chartTime.historyOf(channel, ownRange, w.hasFixedTime);
    const visible = w.curves.filter(({ isVisible }) => isVisible);
    const focused = visible.find((curve) => curve === w.curves[pointedRow]);
    const plotted = visible.flatMap((curve): PlottedCurve[] => {
      const history = historyOf(curve.channel);
      if (!history?.values.some((value) => value !== null)) return [];
      const maxGap = Math.max(staleMs(curve), history.step * 2);
      const lineColor = focused && focused !== curve ? curve.lineColor.slice(0, 7) + FADED : curve.lineColor;
      return [{ history, lineColor, lineWidth: curve.lineWidth, curve: curve.curve, maxGap, source: curve }];
    });
    let reading: Reading | null = isLive ? null : new Map();
    let isPointed = false;
    let decimals: number | undefined;
    if (plotted.length > 0) {
      const histories = plotted.map(({ history }) => history);
      const longest = Math.max(...histories.map((history) => history.range));
      const range = openSpan ? openSpan.end - openSpan.start : isLive ? chartTime.rangeOf(ownRange, w.hasFixedTime) : longest;
      const end = openSpan?.end ?? (span ? Math.max(...histories.map((history) => history.now())) : chartTime.endOf(histories));
      const plot = drawPlot(painter, w.id, plotted, range, end, area, {
        clock: chartTime.clock,
        limits,
        isSwitch: !limits && plotted.every(({ source }) => isSwitchCurve(source)),
        unit,
        padX: PLOT_PAD_X,
        fontSize: axisFontSize(w.size),
        valueRoom: chartTime.valueRoom,
      });
      if (plot) {
        ({ decimals } = plot);
        chartTime.place(w.id, plot);
        isPointed = pointer !== null && pointedRow === -1 && pointInRect(pointer, plot.inside);
        reading = drawTime(painter, plotted, plot, w.size, { isPointed, isLive, moment: span ? chartTime.at : null });
      }
    } else {
      const histories = visible.flatMap(({ channel }) => (channel ? [historyOf(channel)] : []));
      const isLoading = histories.some((history) => history?.version === 0);
      const text = visible.length === 0 ? "All curves hidden" : histories.length === 0 ? "No channel" : isLoading ? "Loading" : "No data";
      painter.text(text, { ...area, y: area.y + (area.height - titleSize) / 2, size: titleSize, color: colors.muted, align: "center" });
    }
    if (w.showLegend || isPointed || (reading && chartTime.measured))
      drawLegend(painter, w, rows ?? legendRows(w, rect, unit), { unit, reading, isLive, decimals });
  },

  controls(w, rect) {
    if (!w.showLegend) return [];
    const rows = legendRows(w, rect, axisUnit(w.curves));
    return rows.slice(0, namedCount(rows.length, w.curves.length)).map((row, index) => ({
      label: curveName(w.curves[index]),
      isOn: w.curves[index].isVisible,
      rect: row,
      change: { curves: w.curves.map((curve, i) => (i === index ? { ...curve, isVisible: !curve.isVisible } : curve)) },
    }));
  },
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

function legendRows(w: ChartLook, rect: Rect, unit: string): readonly Rect[] {
  const { size, curves } = w;
  const fontSize = axisFontSize(size);
  const { padX } = cardMetrics(size);
  const area = plotArea(w, rect);
  const height = scaled(17, size);
  const count = clamp(Math.floor((area.height - fontSize * 3) / height), 1, curves.length);
  const names = Math.max(...curves.map((curve) => curveName(curve).length));
  const units = unit ? 0 : Math.max(...curves.map(({ channel }) => unitSuffix(channelUnits.get(channel)).length));
  const width = Math.min(rect.width - padX * 2, height * 1.5 + textWidth("0".repeat(names + 1 + VALUE_LENGTH + units), fontSize));
  return Array.from({ length: count }, (_, index) => ({ x: rect.x + padX, y: area.y + fontSize + index * height, width, height }));
}

const namedCount = (rows: number, curves: number) => (rows < curves ? rows - 1 : rows);

interface LegendValues {
  readonly unit: string;
  readonly reading: Reading | null;
  readonly isLive: boolean;
  readonly decimals?: number;
}

function drawLegend(painter: Painter, { curves, size }: ChartLook, rows: readonly Rect[], { unit, reading, isLive, decimals }: LegendValues) {
  const colors = canvasColors();
  const fontSize = axisFontSize(size);
  const hasUnits = unit === "";
  const named = namedCount(rows.length, curves.length);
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
    const number = reading ? (reading.get(curve) ?? formatTelemetry(null)) : formatTelemetry(channel ? telemetry.latest(channel) : null, decimals);
    const value = hasUnits ? number + unitSuffix(channelUnits.get(channel)) : number;
    const color = !reading && isStale(curve) ? colors.stale : !isVisible ? colors.hidden : reading && isLive ? colors.reading : colors.text;
    const nameX = x + pad + fontSize * 1.5;
    const nameWidth = Math.max(0, x + width - pad - nameX - textWidth(` ${value}`, fontSize));
    painter.fillRect({ x: x + pad, y: y + pad, width: fontSize, height: fontSize }, 0, isVisible ? lineColor : colors.hidden);
    painter.text(curveName(curve), { ...line, x: nameX, width: nameWidth, color: isVisible ? colors.title : colors.hidden });
    painter.text(value, { ...line, x: x + pad, width: width - pad * 2, color, align: "right" });
  });
}

function drawTime(
  painter: Painter,
  curves: readonly PlottedCurve[],
  plot: PlacedPlot,
  size: SizePreset,
  { isPointed, isLive, moment }: { readonly isPointed: boolean; readonly isLive: boolean; readonly moment: number | null },
): Reading | null {
  const { pointer, chartTime } = painter;
  const { cursor, measured } = chartTime;
  const { inside, timeAt, xOf } = plot;
  const right = inside.x + inside.width;
  // A sliding chart ends at the shown moment, so only a fixed chart has to mark it.
  const marked = moment !== null && xOf(moment) >= inside.x && xOf(moment) <= right ? moment : null;
  if (marked !== null) painter.fillRect({ x: xOf(marked), y: inside.y, width: 1 / painter.scale, height: inside.height }, 0, canvasColors().text);
  if (measured && xOf(measured.end) > inside.x && xOf(measured.start) < right) return drawMeasured(painter, curves, plot, size, measured);
  if (isPointed && pointer) return drawCursor(painter, curves, plot, size, { time: timeAt(pointer.x), x: pointer.x, isPointed });
  if (cursor !== null && xOf(cursor) >= inside.x && xOf(cursor) <= right) {
    return drawCursor(painter, curves, plot, size, { time: cursor, x: xOf(cursor), isPointed });
  }
  if (marked !== null) drawDots(painter, curves, plot, [marked]);
  return isLive && marked === null ? null : readAt(curves, marked ?? timeAt(right), plot.decimals);
}

const isSwitchCurve = ({ channel }: ChartCurve) => channelTypes.get(channel) === "bool";

const readAt = (curves: readonly PlottedCurve[], time: number, decimals: number): Reading =>
  new Map(
    curves.map(({ history, maxGap, source }) => {
      const value = sampleAt(history, time, maxGap)?.value;
      return [source, formatTelemetry(value !== undefined && isSwitchCurve(source) ? value === 1 : value, decimals)];
    }),
  );

function drawCursor(
  painter: Painter,
  curves: readonly PlottedCurve[],
  plot: PlacedPlot,
  size: SizePreset,
  { time, x, isPointed }: { readonly time: number; readonly x: number; readonly isPointed: boolean },
): Reading {
  const { inside } = plot;
  painter.fillRect({ x, y: inside.y, width: 1 / painter.scale, height: inside.height }, 0, canvasColors().muted);
  drawDots(painter, curves, plot, [time]);
  if (isPointed) {
    const { clock } = painter.chartTime;
    const label = momentLabel(time, 1, clock);
    const font = axisFontSize(size);
    drawTimeLabel(painter, plot, x, textWidth(label, font) + font <= inside.width ? label : clockTime(time, clock, 12), size);
  }
  return readAt(curves, time, plot.decimals);
}

function drawMeasured(
  painter: Painter,
  curves: readonly PlottedCurve[],
  plot: PlacedPlot,
  size: SizePreset,
  { start, end }: TimeSpan,
): Reading {
  const colors = canvasColors();
  const { inside, xOf, decimals } = plot;
  const [from, to] = [start, end].map((time) => clamp(xOf(time), inside.x, inside.x + inside.width));
  painter.fillRect({ x: from, y: inside.y, width: to - from, height: inside.height }, 0, colors.accent + MEASURED);
  for (const x of [from, to]) painter.fillRect({ x, y: inside.y, width: 1 / painter.scale, height: inside.height }, 0, colors.muted);
  drawDots(painter, curves, plot, [start, end]);
  drawTimeLabel(painter, plot, (from + to) / 2, `${((end - start) / 1000).toFixed(3)} s`, size);
  return new Map(
    curves.map(({ history, maxGap, source }) => {
      const [first, last] = [start, end].map((time) => sampleAt(history, time, maxGap)?.value);
      return [source, first === undefined || last === undefined ? formatTelemetry(null) : `Δ${formatTelemetry(last - first, decimals)}`];
    }),
  );
}

function drawDots(painter: Painter, curves: readonly PlottedCurve[], { inside, xOf, yOf }: PlacedPlot, times: readonly number[]) {
  const { ctx } = painter;
  ctx.save();
  ctx.beginPath();
  ctx.rect(inside.x, inside.y, inside.width, inside.height);
  ctx.clip();
  for (const { history, maxGap, source } of curves) {
    for (const time of times) {
      const sample = sampleAt(history, time, maxGap);
      if (sample) painter.dot({ x: xOf(sample.time), y: yOf(sample.value) }, source.lineWidth / 2 + 1.5, source.lineColor);
    }
  }
  ctx.restore();
}

function drawTimeLabel(painter: Painter, { inside }: PlacedPlot, center: number, text: string, size: SizePreset) {
  const colors = canvasColors();
  const fontSize = axisFontSize(size);
  const bottom = inside.y + inside.height;
  const width = textWidth(text, fontSize) + fontSize;
  const x = clamp(center - width / 2, inside.x, Math.max(inside.x, inside.x + inside.width - width));
  painter.fillRect({ x, y: bottom + fontSize * 0.3, width, height: fontSize * 1.6 }, 0, colors.legend.slice(0, 7));
  painter.text(text, { x, y: bottom + fontSize * 0.6, width, size: fontSize, color: colors.text, align: "center" });
}

function minSizeOf({ size }: { readonly size: SizePreset }) {
  return { width: scaled(160, size), height: scaled(96, size) };
}
