import { clamp, parseDuration } from "../../../lib/values.ts";
import type { TimeSpan } from "../../channels/history.ts";
import { shown } from "../../channels/shown.ts";
import { formatTelemetry } from "../../channels/telemetry.ts";
import { channelTypes, channelUnits } from "../../channels/units.ts";
import { momentLabel } from "../../timeline/labels.ts";
import { choice, color, flag, list, number, optionalNumber, readFields, text, type ValuesOf } from "../model/fields.ts";
import { pointInRect, type Point, type Rect } from "../model/geometry.ts";
import { CORNER_RADIUS, LIMITS, canvasColors, lineOn, type SizePreset } from "../model/style.ts";
import { textWidth } from "../model/text.ts";
import { cardFill, cardMetrics, colorsOn, drawCard, scaled, titledCardFields } from "./card.ts";
import { PLAYHEADS, TIME_WINDOWS } from "./chart-time.ts";
import { defineWidget } from "./definition.ts";
import type { Painter } from "./painter.ts";
import { CURVES, drawPlot, sampleAt, type PlacedPlot, type PlotCurve } from "./plot.ts";
import { isStale, sourceFields, staleMs } from "./source.ts";

const CURVE_COLORS = ["#6b9bff", "#58a92c", "#d060b8", "#7d8f1c", "#8a5fe2", "#00a59b", "#4b7fd0"] as const;
export const MAX_CURVES = CURVE_COLORS.length;
const VALUE_LENGTH = 7;
// The same for every size of text, so that charts of the same width have plots of the same width.
const PLOT_PAD_X = cardMetrics("md").padX;
const LINE_WIDTH = 1.5;
const POINTER_GAP = 12;
// The time ticks take this many lines of text below the plot.
const TIME_AXIS_LINES = 2;
const FADED = "30";
const MEASURED = "33";
const TIME_RANGE = number(60, LIMITS.timeRange);
// In seconds. Charts that were saved before a range could be typed have a text, such as 5s.
const timeRange: typeof TIME_RANGE = {
  ...TIME_RANGE,
  read: (raw) => TIME_RANGE.read(typeof raw === "string" ? parseDuration(raw) : raw),
};

export const LEGEND_POSITIONS = ["top-left", "top-right", "bottom-left", "bottom-right"] as const;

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

// Charts were saved without a time window before it could be automatic, and with one switch for both limits of the values.
export const readOldChart = ({ timeWindow, timeRange, valueScale, minValue = 0, maxValue = 100 }: Readonly<Record<string, unknown>>) => ({
  ...(timeWindow === undefined && timeRange !== undefined && { timeWindow: "sliding" }),
  ...(valueScale === "fixed" && { yMin: minValue, yMax: maxValue }),
});

export const defaultTitle = ([first, ...others]: readonly ChartCurve[]) => (others.length === 0 && first.channel ? curveName(first) : "Chart");

export const chartWidget = defineWidget({
  kind: "chart",
  name: "Chart",
  folder: "Telemetry",
  fields: {
    ...titledCardFields,
    showLegend: flag(true),
    showValues: flag(true),
    legendPosition: choice(LEGEND_POSITIONS, "top-left"),
    width: number(360, LIMITS.widgetSize),
    height: number(200, LIMITS.widgetSize),
    timeWindow: choice(TIME_WINDOWS, "automatic"),
    timeRange,
    playhead: choice(PLAYHEADS, "right"),
    startTime: number(0, LIMITS.moment),
    endTime: number(0, LIMITS.moment),
    hasFixedTime: flag(false),
    yMin: optionalNumber(LIMITS.channelValue, 6),
    yMax: optionalNumber(LIMITS.channelValue, 6),
    curves: list(curveFields, MAX_CURVES),
  },

  contentSize: ({ width, height }) => ({ width, height }),
  minSize: minSizeOf,
  afterEdit(_, after) {
    const min = minSizeOf(after);
    return { width: Math.max(min.width, after.width), height: Math.max(min.height, after.height) };
  },

  draw(painter, w, rect) {
    const colors = colorsOn(w.fillColor);
    drawCard(painter, w, rect);
    const { padX, padY, titleSize } = cardMetrics(w.size);
    const area = plotArea(w, rect);
    if (w.showLabel) {
      const title = w.label || defaultTitle(w.curves);
      painter.text(title, { x: rect.x + padX, y: rect.y + padY, width: Math.max(0, rect.width - padX * 2), size: titleSize, color: colors.text });
    }

    const { chartTime, pointer } = painter;
    const { length, end } = chartTime.viewOf(w);
    const visible = w.curves.filter(({ isVisible }) => isVisible);
    const pointedRow = w.showLegend && pointer ? namedRows(w, rect).findIndex((row) => pointInRect(pointer, row)) : -1;
    const focused = visible.find((curve) => curve === w.curves[pointedRow]);
    const plotted = visible.flatMap((curve): PlottedCurve[] => {
      const history = chartTime.historyOf(w, curve.channel);
      if (!history) return [];
      const maxGap = Math.max(staleMs(curve), history.step * 2);
      const color = lineOn(curve.lineColor, cardFill(w.fillColor));
      const lineColor = focused && focused !== curve ? color.slice(0, 7) + FADED : color;
      return [{ history, lineColor, lineWidth: curve.lineWidth, curve: curve.curve, maxGap, source: curve }];
    });
    const histories = plotted.map(({ history }) => history);

    let plot: PlacedPlot | null = null;
    if (histories.length > 0) {
      const isOpenFixed = chartTime.isOpenFixed(w);
      const zoomed = chartTime.valuesOf(w.id);
      const limits = zoomed ? { min: zoomed[0], max: zoomed[1] } : { min: w.yMin, max: w.yMax };
      const time = {
        range: end === null || isOpenFixed ? length : Math.max(...histories.map((history) => history.range)),
        end: end === null ? chartTime.endOf(histories) : isOpenFixed ? end : Math.max(...histories.map((history) => history.now())),
      };
      plot = drawPlot(painter, w.id, plotted, { ...time, limits }, area, {
        clock: chartTime.clock,
        isSwitch: plotted.every(({ source }) => isSwitchCurve(source)),
        padX: PLOT_PAD_X,
        fontSize: axisFontSize(w.size),
        valueRoom: chartTime.valueRoom,
        colors: { muted: colors.muted, grid: colors.grid },
      });
    }
    const hasValues = histories.some(({ values }) => values.some((value) => value !== null));
    if (!hasValues) {
      const isLoading = histories.some(({ version }) => version === 0);
      const text = visible.length === 0 ? "All series hidden" : histories.length === 0 ? "No channel" : isLoading ? "Loading" : "No data";
      painter.text(text, { ...area, y: area.y + (area.height - titleSize) / 2, size: titleSize, color: colors.muted, align: "center" });
    }
    if (plot) {
      chartTime.place(w.id, plot);
      plotInsets.set(w.id, plot.inside.x - rect.x);
      drawMoment(painter, plot, end === null ? null : chartTime.moment);
    }
    const { measured } = chartTime;
    const changes = plot && measured && isInPlot(plot, measured) ? drawMeasured(painter, plotted, plot, w.size, measured) : null;
    if (plot && !changes) drawCursor(painter, plotted, plot);
    if (w.showLegend || changes) drawLegend(painter, w, legendRows(w, rect), changes, plot?.decimals);
    if (plot && hasValues && !changes && pointer && pointedRow === -1 && pointInRect(pointer, plot.inside)) drawTooltip(painter, w, rect, plotted, plot, pointer);
    const { box } = chartTime;
    if (plot && box?.id === w.id) drawBox(painter, box);
  },

  controls(w, rect) {
    if (!w.showLegend) return [];
    return namedRows(w, rect).map((row, index) => ({
      label: curveName(w.curves[index]),
      isOn: w.curves[index].isVisible,
      rect: row,
      change: { curves: w.curves.map((curve, i) => (i === index ? { ...curve, isVisible: !curve.isVisible } : curve)) },
    }));
  },
});

interface ChartLook {
  readonly id: string;
  readonly size: SizePreset;
  readonly showLabel: boolean;
  readonly showValues: boolean;
  readonly legendPosition: (typeof LEGEND_POSITIONS)[number];
  readonly fillColor: string;
  readonly curves: readonly ChartCurve[];
}

type PlottedCurve = PlotCurve & { readonly source: ChartCurve };

// Where the plot of each chart starts beside its values. The legend stands inside the plot.
const plotInsets = new Map<string, number>();

const axisFontSize = (size: SizePreset) => scaled(10, size);

function plotArea({ size, showLabel }: Pick<ChartLook, "size" | "showLabel">, rect: Rect): Rect {
  const { padY, titleHeight } = cardMetrics(size);
  const top = showLabel ? padY + titleHeight : 0;
  return { x: rect.x, y: rect.y + top, width: rect.width, height: Math.max(0, rect.height - top) };
}

const unitOf = ({ channel }: ChartCurve) => {
  const unit = channel ? channelUnits.get(channel) : "";
  return unit && unit !== "%" ? ` ${unit}` : unit;
};

const isSwitchCurve = ({ channel }: ChartCurve) => channelTypes.get(channel) === "bool";

function legendRows(w: ChartLook, rect: Rect): readonly Rect[] {
  const { id, size, curves, showValues, legendPosition } = w;
  const fontSize = axisFontSize(size);
  const { padX } = cardMetrics(size);
  const area = plotArea(w, rect);
  const height = scaled(17, size);
  const room = area.height - fontSize * (1 + TIME_AXIS_LINES);
  const count = clamp(Math.floor(room / height), 1, curves.length);
  const left = plotInsets.get(id) ?? padX;
  const letters = Math.max(...curves.map((curve) => curveName(curve).length + (showValues ? 1 + VALUE_LENGTH + unitOf(curve).length : 0)));
  const width = Math.min(rect.width - left - padX, height * 1.5 + textWidth("0".repeat(letters), fontSize) + (height - fontSize) / 2);
  const x = legendPosition.endsWith("left") ? rect.x + left : rect.x + rect.width - padX - width;
  const y = area.y + fontSize + (legendPosition.startsWith("top") ? 0 : Math.max(0, room - count * height));
  return Array.from({ length: count }, (_, index) => ({ x, y: y + index * height, width, height }));
}

// The last row says how many series are left out when not all of them fit.
const namedCount = (rows: number, curves: number) => (rows < curves ? rows - 1 : rows);
const namedRows = (w: ChartLook, rect: Rect) => {
  const rows = legendRows(w, rect);
  return rows.slice(0, namedCount(rows.length, w.curves.length));
};

type Changes = ReadonlyMap<ChartCurve, string>;

// The values are those of the shown moment, like in every other widget. While the user measures, they are the change between both times.
function drawLegend(painter: Painter, { curves, size, showValues, fillColor }: ChartLook, rows: readonly Rect[], changes: Changes | null, decimals?: number) {
  const colors = canvasColors();
  const fontSize = axisFontSize(size);
  const named = namedCount(rows.length, curves.length);
  painter.fillRect({ ...rows[0], height: rows[0].height * rows.length }, 0, colors.legend);
  rows.forEach(({ x, y, width, height }, index) => {
    const pad = (height - fontSize) / 2;
    const line = { y: y + pad, size: fontSize };
    if (index === named) {
      const text = named === 0 ? `${curves.length} series` : `+${curves.length - named} more`;
      painter.text(text, { ...line, x: x + pad, width: width - pad * 2, color: colors.muted });
      return;
    }
    const curve = curves[index];
    const { channel, isVisible, lineColor } = curve;
    const reading = changes ? (changes.get(curve) ?? formatTelemetry(null)) : formatTelemetry(channel ? shown.latest(channel) : null, decimals);
    const value = showValues || changes ? reading + unitOf(curve) : "";
    const nameX = x + pad + fontSize * 1.5;
    const nameWidth = Math.max(0, x + width - pad - nameX - textWidth(value && ` ${value}`, fontSize));
    painter.fillRect({ x: x + pad, y: y + pad, width: fontSize, height: fontSize }, 0, isVisible ? lineOn(lineColor, cardFill(fillColor)) : colors.hidden);
    painter.text(curveName(curve), { ...line, x: nameX, width: nameWidth, color: isVisible ? colors.title : colors.hidden });
    const color = !isVisible ? colors.hidden : !changes && isStale(curve) ? colors.stale : colors.text;
    painter.text(value, { ...line, x: x + pad, width: width - pad * 2, color, align: "right" });
  });
}

// A line can be up to a pixel past the edge, because the plot moves by whole pixels.
function drawLine(painter: Painter, { inside, xOf }: PlacedPlot, time: number, color: string) {
  const width = LINE_WIDTH / painter.scale;
  const right = inside.x + inside.width;
  const x = xOf(time);
  if (x < inside.x || x > right + width * 2) return;
  painter.fillRect({ x: Math.min(x, right - width), y: inside.y, width, height: inside.height }, 0, color);
}

// A live chart ends at the shown moment, so its edge already marks it.
function drawMoment(painter: Painter, plot: PlacedPlot, moment: number | null) {
  if (moment !== null) drawLine(painter, plot, moment, canvasColors().text);
}

function drawCursor(painter: Painter, curves: readonly PlottedCurve[], plot: PlacedPlot) {
  const { cursor } = painter.chartTime;
  if (cursor === null) return;
  drawLine(painter, plot, cursor, canvasColors().reading);
  drawDots(painter, curves, plot, [cursor]);
}

function drawTooltip(
  painter: Painter,
  { size }: Pick<ChartLook, "size">,
  rect: Rect,
  curves: readonly PlottedCurve[],
  { timeAt, decimals }: PlacedPlot,
  pointer: Point,
) {
  const colors = canvasColors();
  const time = timeAt(pointer.x);
  const fontSize = axisFontSize(size);
  const rowHeight = scaled(17, size);
  const pad = (rowHeight - fontSize) / 2 + 2;
  const gap = POINTER_GAP / painter.scale;
  const rows = curves.map(({ history, maxGap, lineColor, source }) => {
    const value = sampleAt(history, time, maxGap)?.value;
    const reading = formatTelemetry(value !== undefined && isSwitchCurve(source) ? value === 1 : value, decimals);
    return { name: curveName(source), value: reading + unitOf(source), color: lineColor };
  });
  const title = momentLabel(time, 1, painter.chartTime.clock);
  const widest = Math.max(textWidth(title, fontSize), ...rows.map(({ name, value }) => textWidth(`${name}  ${value}`, fontSize) + fontSize * 1.5));
  const width = Math.min(rect.width, widest + pad * 2);
  const height = (rows.length + 1) * rowHeight + pad * 2 - (rowHeight - fontSize);
  const fitsRight = pointer.x + gap + width <= rect.x + rect.width;
  const x = Math.max(rect.x, fitsRight ? pointer.x + gap : pointer.x - gap - width);
  const y = clamp(pointer.y + gap, rect.y, Math.max(rect.y, rect.y + rect.height - height));
  painter.fillRect({ x, y, width, height }, CORNER_RADIUS, colors.legend.slice(0, 7));
  painter.text(title, { x: x + pad, y: y + pad, width: width - pad * 2, size: fontSize, color: colors.text });
  rows.forEach(({ name, value, color }, index) => {
    const line = { y: y + pad + (index + 1) * rowHeight, size: fontSize };
    const nameX = x + pad + fontSize * 1.5;
    painter.fillRect({ x: x + pad, y: line.y, width: fontSize, height: fontSize }, 0, color.slice(0, 7));
    painter.text(name, { ...line, x: nameX, width: Math.max(0, x + width - pad - nameX - textWidth(` ${value}`, fontSize)), color: colors.title });
    painter.text(value, { ...line, x: x + pad, width: width - pad * 2, color: colors.text, align: "right" });
  });
}

const isInPlot = ({ inside, xOf }: PlacedPlot, { start, end }: TimeSpan) => xOf(end) > inside.x && xOf(start) < inside.x + inside.width;

function drawMeasured(painter: Painter, curves: readonly PlottedCurve[], plot: PlacedPlot, size: SizePreset, { start, end }: TimeSpan): Changes {
  const { inside, xOf, decimals } = plot;
  const [from, to] = [start, end].map((time) => clamp(xOf(time), inside.x, inside.x + inside.width));
  painter.fillRect({ x: from, y: inside.y, width: to - from, height: inside.height }, 0, canvasColors().accent + MEASURED);
  for (const time of [start, end]) drawLine(painter, plot, time, canvasColors().muted);
  drawDots(painter, curves, plot, [start, end]);
  drawTimeLabel(painter, plot, (from + to) / 2, `${((end - start) / 1000).toFixed(3)} s`, size);
  return new Map(
    curves.map(({ history, maxGap, source }) => {
      const [first, last] = [start, end].map((time) => sampleAt(history, time, maxGap)?.value);
      return [source, first === undefined || last === undefined ? formatTelemetry(null) : `Δ${formatTelemetry(last - first, decimals)}`];
    }),
  );
}

function drawBox(painter: Painter, { from, to }: { readonly from: Point; readonly to: Point }) {
  const { accent } = canvasColors();
  const box = { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), width: Math.abs(to.x - from.x), height: Math.abs(to.y - from.y) };
  painter.fillRect(box, 0, accent + MEASURED);
  painter.strokeRect(box, 0, 1 / painter.scale, accent);
}

function drawDots(painter: Painter, curves: readonly PlottedCurve[], { inside, xOf, yOf }: PlacedPlot, times: readonly number[]) {
  const { ctx } = painter;
  ctx.save();
  ctx.beginPath();
  ctx.rect(inside.x, inside.y, inside.width, inside.height);
  ctx.clip();
  for (const { history, maxGap, lineWidth, lineColor } of curves) {
    for (const time of times) {
      const sample = sampleAt(history, time, maxGap);
      if (sample) painter.dot({ x: xOf(sample.time), y: yOf(sample.value) }, lineWidth / 2 + 1.5, lineColor.slice(0, 7));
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
