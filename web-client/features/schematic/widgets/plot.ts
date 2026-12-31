import uPlot from "uplot";
import { lowestBy } from "../../../lib/values.ts";
import type { ChannelHistory } from "../../channels/history.ts";
import { formatTelemetry } from "../../channels/telemetry.ts";
import { clockOrigin, clockTime } from "../../timeline/labels.ts";
import type { Clock } from "../../timeline/clock.ts";
import type { Rect } from "../model/geometry.ts";
import { canvasColors } from "../model/style.ts";
import { fontOf } from "../model/text.ts";
import type { Painter } from "./painter.ts";
import { STEPS, TIME_STEPS_MS, decimalsOf, markedStep, stableRange, wholeSteps, withLimits, type Limits, type Range } from "./plot-scale.ts";

export const CURVES = ["linear", "smooth", "step"] as const;

export interface PlotCurve {
  readonly history: ChannelHistory;
  readonly lineColor: string;
  readonly lineWidth: number;
  readonly curve: (typeof CURVES)[number];
  readonly maxGap: number;
}

interface PlotStyle {
  readonly clock: Clock;
  readonly isSwitch: boolean;
  readonly fontSize: number;
  readonly padX: number;
  readonly valueRoom: number;
}

const MIN_DOT = 3;
const MIN_PIXELS = 8;
const MAX_DECIMALS = 12;
const EXPAND_NULLS = 2;
const CHAR_WIDTH = 0.6;
const TIME_LENGTH = "00:00:00".length;
const FINE_TIME_LENGTH = "00:00:00.000".length;
const FINE_RANGE_MS = 5000;
const FINE_TIME_STEPS_MS = [1, 5, 10, 50, 100, 500];
const AXIS_GAP = 0.7;
const MIN_VALUE_LENGTH = 4;
// The room above TRUE and below FALSE, so that the line does not touch the edges.
const SWITCH_RANGE: Range = [-0.1, 1.1];

const MAX_PIXELS = 4096;
const ZOOM_REDRAW_MS = 250;

interface Drawn {
  readonly look: string;
  readonly curves: readonly PlotCurve[];
  readonly scale: number;
  readonly drawnAt: number;
  readonly plot: uPlot;
  readonly shown: Shown;
}

interface Shown {
  range: number;
  version: number;
  end: number;
  limits: Limits;
  // The range that fits the values.
  values: Range | null;
  valueRoom: number;
}

export interface PlacedPlot {
  readonly range: number;
  readonly inside: Rect;
  readonly timeAt: (x: number) => number;
  readonly xOf: (time: number) => number;
  readonly yOf: (value: number) => number;
  readonly valueAt: (y: number) => number;
  readonly values: Range;
  readonly decimals: number;
  // The width that the values of this chart need, without the room for those of other charts.
  readonly valueRoom: number;
}

const plots = new WeakMap<ChannelHistory, Map<string, Drawn>>();

const versionOf = (curves: readonly PlotCurve[]) => curves.reduce((sum, { history }) => sum + history.version, 0);

const dataOf = (curves: readonly PlotCurve[]) =>
  uPlot.join(
    curves.map(({ history }): uPlot.AlignedData => [history.times, history.values]),
    curves.map(() => [0, EXPAND_NULLS]),
  );

export function drawPlot(
  { ctx, scale: zoom }: Painter,
  id: string,
  curves: readonly PlotCurve[],
  { range, end: newest, limits }: { readonly range: number; readonly end: number; readonly limits: Limits },
  area: Rect,
  style: PlotStyle,
): PlacedPlot | null {
  const { devicePixelRatio } = window;
  const scale = Math.min(zoom, MAX_PIXELS / devicePixelRatio / Math.max(area.width, area.height));
  const size = { width: Math.round(area.width * scale), height: Math.round(area.height * scale) };
  if (size.width < MIN_PIXELS || size.height < MIN_PIXELS) return null;

  const [{ history: first }] = curves;
  const ofHistory = plots.get(first) ?? new Map<string, Drawn>();
  plots.set(first, ofHistory);
  const colors = canvasColors();
  const timeLength = range < FINE_RANGE_MS ? FINE_TIME_LENGTH : TIME_LENGTH;
  const looks = curves.map(({ lineColor, lineWidth, curve, maxGap }) => [lineColor, lineWidth, curve, maxGap]);
  const look = JSON.stringify([area.width, area.height, devicePixelRatio, style, timeLength, looks, colors.muted, colors.grid]);
  let drawn = ofHistory.get(id);
  const isSame = drawn?.look === look && curves.every(({ history }, i) => history === drawn?.curves[i].history);
  const isZooming = drawn !== undefined && drawn.scale !== scale && performance.now() - drawn.drawnAt < ZOOM_REDRAW_MS;
  if (!drawn || !isSame || (drawn.scale !== scale && !isZooming)) {
    // Release the previous offscreen canvas GPU backing store immediately before GC.
    if (drawn) {
      drawn.plot.ctx.canvas.width = 0;
      drawn.plot.ctx.canvas.height = 0;
    }
    const shown: Shown = { range, version: versionOf(curves), end: newest, limits, values: drawn?.shown.values ?? null, valueRoom: 0 };
    drawn = { look, curves, scale, drawnAt: performance.now(), shown, plot: createPlot(curves, shown, size, scale, style, timeLength, colors) };
    ofHistory.set(id, drawn);
  }
  const { plot, shown } = drawn;
  const timePerPixel = range / Math.max(1, plot.bbox.width);
  const end = Math.floor(newest / timePerPixel) * timePerPixel;
  const version = versionOf(curves);
  const isLimited = limits.min !== shown.limits.min || limits.max !== shown.limits.max;
  if (range !== shown.range || end !== shown.end || version !== shown.version || isLimited) {
    shown.limits = limits;
    shown.range = range;
    shown.end = end;
    shown.version = version;
    plot.batch(() => plot.setData(dataOf(curves)));
  }

  const { a, e: left, f: top } = ctx.getTransform();
  const { canvas } = plot.ctx;
  const stretch = zoom / drawn.scale;
  ctx.save();
  ctx.resetTransform();
  ctx.drawImage(canvas, Math.round(area.x * a + left), Math.round(area.y * a + top), canvas.width * stretch, canvas.height * stretch);
  ctx.restore();

  const pixels = devicePixelRatio * drawn.scale;
  const { bbox } = plot;
  const inside = { x: area.x + bbox.left / pixels, y: area.y + bbox.top / pixels, width: bbox.width / pixels, height: bbox.height / pixels };
  const min = plot.scales.y.min ?? 0;
  const max = plot.scales.y.max ?? 1;
  return {
    range,
    inside,
    timeAt: (x) => (inside.width > 0 ? shown.end - range * (1 - (x - inside.x) / inside.width) : shown.end),
    xOf: (time) => area.x + plot.valToPos(time, "x", true) / pixels,
    yOf: (value) => area.y + plot.valToPos(value, "y", true) / pixels,
    valueAt: (y) => (inside.height > 0 ? max - ((y - inside.y) / inside.height) * (max - min) : min),
    values: [min, max],
    decimals: Math.min(MAX_DECIMALS, decimalsOf((max - min) / 100)),
    valueRoom: shown.valueRoom,
  };
}

function createPlot(
  curves: readonly PlotCurve[],
  shown: Shown,
  size: { width: number; height: number },
  scale: number,
  style: PlotStyle,
  timeLength: number,
  colors: { readonly muted: string; readonly grid: string },
): uPlot {
  const fontSize = Math.max(1, Math.round(style.fontSize * scale));
  const padX = style.padX * scale;
  const charWidth = CHAR_WIDTH * fontSize;
  const { clock } = style;
  const timeWidth = (timeLength + (clock.mode === "mission" ? 3 : 0)) * charWidth;
  const isFine = timeLength === FINE_TIME_LENGTH;
  const axis = { stroke: colors.muted, font: fontOf(fontSize), gap: fontSize * AXIS_GAP, ticks: { show: false }, grid: { stroke: colors.grid, width: 1 } };

  const formatTimes = (plot: uPlot, times: number[]) =>
    times.map((time) => {
      const isCut = plot.valToPos(time, "x") + timeWidth / 2 > plot.bbox.width / window.devicePixelRatio + padX;
      return isCut ? null : clockTime(time, clock, timeLength);
    });

  const timeSteps = isFine ? [...FINE_TIME_STEPS_MS, ...TIME_STEPS_MS] : TIME_STEPS_MS;
  const options: uPlot.Options = {
    ...size,
    ms: 1,
    legend: { show: false },
    cursor: { show: false },
    padding: [fontSize, padX, 0, padX / 2],
    scales: {
      x: { range: () => [shown.end - shown.range, shown.end] },
      y: {
        range: (_, min, max) => {
          if (style.isSwitch) return withLimits(SWITCH_RANGE, shown.limits) ?? SWITCH_RANGE;
          if (min !== null && max !== null) shown.values = stableRange(shown.values, min, max);
          return withLimits(shown.values, shown.limits) ?? [null, null];
        },
      },
    },
    axes: [
      {
        ...axis,
        size: fontSize * 2,
        space: timeWidth * 1.6,
        incrs: timeSteps,
        splits: (_plot, _axis, min, max, step) => {
          // Align ticks with the selected clock, even when T0 falls between seconds.
          const origin = clockOrigin(clock, min);
          return wholeSteps(min - origin, max - origin, markedStep(step, max - min, timeSteps)).map((tick) => tick + origin);
        },
        values: formatTimes,
      },
      {
        ...axis,
        side: 3,
        size: (_, values) => {
          const length = Math.max(MIN_VALUE_LENGTH, ...(values ?? []).map((value) => value.length));
          shown.valueRoom = (length * CHAR_WIDTH + AXIS_GAP) * style.fontSize;
          return Math.max(shown.valueRoom, style.valueRoom) * scale;
        },
        space: fontSize * 2.5,
        incrs: STEPS,
        ...(style.isSwitch && { splits: [0, 1] }),
        values: (_, values, _axis, _space, step) =>
          values.map((value) => (style.isSwitch ? formatTelemetry(value === 1) : value.toFixed(decimalsOf(step)))),
      },
    ],
    series: [
      {},
      ...curves.map(({ history, lineColor, lineWidth, curve, maxGap }) => ({
        stroke: lineColor,
        width: Math.max(1 / window.devicePixelRatio, lineWidth * scale),
        paths: pathsOf(curve),
        gaps: (plot: uPlot, _series: number, _first: number, _last: number, gaps: uPlot.Series.Gaps) => addTimeGaps(plot, history, maxGap, gaps),
        points: {
          show: false,
          filter: (plot: uPlot) => isolatedSamples(history, maxGap).map((index) => plot.valToIdx(history.times[index])),
          fill: lineColor,
          size: Math.max(MIN_DOT, lineWidth * 1.5) * scale,
          width: 0,
        },
        pxAlign: 0,
      })),
    ],
  };
  const plot = new uPlot(options, dataOf(curves), (self, init) => self.batch(init));
  plot.destroy();
  return plot;
}

const DOT_REACH = 4;

type Samples = Pick<ChannelHistory, "times" | "values">;

const isBroken = ({ times, values }: Samples, index: number, maxGap: number) =>
  index <= 0 || index >= times.length || values[index] === null || values[index - 1] === null || times[index] - times[index - 1] > maxGap;

export const isolatedSamples = (samples: Samples, maxGap: number): number[] =>
  samples.values.flatMap((value, i) => (value !== null && isBroken(samples, i, maxGap) && isBroken(samples, i + 1, maxGap) ? [i] : []));

export function sampleAt(samples: Samples & { readonly step: number }, time: number, maxGap: number): { time: number; value: number } | null {
  const { times, values, step } = samples;
  const next = firstFrom(times, time);
  const reach = isBroken(samples, next, maxGap) ? step * DOT_REACH : Infinity;
  let before = next - 1;
  let after = next;
  while (before >= 0 && values[before] === null) before--;
  while (after < times.length && values[after] === null) after++;
  const measured = [before, after].flatMap((i) => (values[i] === undefined || values[i] === null ? [] : [{ time: times[i], value: values[i] }]));
  return lowestBy(measured, (sample) => Math.abs(sample.time - time), reach) ?? null;
}

function firstFrom(times: readonly number[], time: number): number {
  let low = 0;
  let high = times.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (times[middle] < time) low = middle + 1;
    else high = middle;
  }
  return low;
}

function addTimeGaps(plot: uPlot, { times, values }: Samples, maxGap: number, gaps: uPlot.Series.Gaps) {
  const count = gaps.length;
  for (let i = 1; i < times.length; i++) {
    if (values[i] === null || values[i - 1] === null || times[i] - times[i - 1] <= maxGap) continue;
    gaps.push([plot.valToPos(times[i - 1], "x", true), plot.valToPos(times[i], "x", true)]);
  }
  return gaps.length > count ? gaps.sort(([a], [b]) => a - b) : gaps;
}

function pathsOf(curve: PlotCurve["curve"]): uPlot.Series.PathBuilder {
  const { linear, spline, stepped } = uPlot.paths;
  return curve === "smooth" ? spline!() : curve === "step" ? stepped!({ align: 1 }) : linear!();
}
