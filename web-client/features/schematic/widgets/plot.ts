import uPlot from "uplot";
import { lowestBy } from "../../../lib/values.ts";
import type { ChannelHistory } from "../../channels/history.ts";
import type { Rect } from "../model/geometry.ts";
import { canvasColors } from "../model/style.ts";
import { fontOf } from "../model/text.ts";
import type { Painter } from "./painter.ts";
import { STEPS, decimalsOf, stableRange, type Range } from "./plot-scale.ts";

export const CURVES = ["linear", "smooth", "step"] as const;

export interface PlotCurve {
  readonly history: ChannelHistory;
  readonly lineColor: string;
  readonly lineWidth: number;
  readonly curve: (typeof CURVES)[number];
  /** The line is interrupted where samples are more milliseconds apart than this. */
  readonly maxGap: number;
}

interface PlotStyle {
  /** The values at the bottom and top. Null to follow the curves. */
  readonly limits: Range | null;
  /** Written behind every value of the axis. */
  readonly unit: string;
  readonly fontSize: number;
  /** Empty space at the left and right. */
  readonly padX: number;
}

/** Smallest diameter of a sample without a line. */
const MIN_DOT = 3;
const MIN_PIXELS = 8;
const MAX_DECIMALS = 12;
/** Tells `uPlot.join` that a null also interrupts the line at the times of the other curves around it. */
const EXPAND_NULLS = 2;
const CHAR_WIDTH = 0.6;
const TIME_LENGTH = "00:00:00".length;
/** Labels at least this wide keep the plot the same width while the values change. */
const MIN_VALUE_LENGTH = 4;
const TIME_STEPS_MS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600].map((seconds) => seconds * 1000);

/** The largest side of the canvas of a plot. Zoomed in further it is stretched, because a canvas of 10,000 by 5,000 already takes 200 MB. */
const MAX_PIXELS = 4096;
/** While zooming, a plot is stretched instead of drawn again for every step, which takes a few milliseconds for each chart. */
const ZOOM_REDRAW_MS = 250;

interface Drawn {
  readonly look: string;
  readonly curves: readonly PlotCurve[];
  /** Pixels per canvas unit that it was drawn with. */
  readonly scale: number;
  readonly drawnAt: number;
  readonly plot: uPlot;
  readonly shown: Shown;
}

/** What the plot currently shows. */
interface Shown {
  /** Sum of the versions of the histories. */
  version: number;
  /** Time at the right edge. */
  end: number;
  values: Range | null;
}

/** Where a plot is on the schematic, to draw on top of it. */
export interface PlacedPlot {
  /** The area between the axes. */
  readonly inside: Rect;
  readonly timeAt: (x: number) => number;
  readonly xOf: (time: number) => number;
  readonly yOf: (value: number) => number;
  /** Decimals that tell apart values about a hundredth of the height from each other. */
  readonly decimals: number;
}

/** The plot of each chart, by the first history it shows and the id of its widget. It is drawn on a canvas of its own that is not on the page. */
const plots = new WeakMap<ChannelHistory, Map<string, Drawn>>();

/**
 * Time at the right edge. Every curve keeps the time that its device measured, so the clock that is furthest ahead decides.
 * The API warns about devices whose clock is wrong.
 */
function endOf(curves: readonly PlotCurve[]): number {
  const histories = curves.map(({ history }) => history);
  const withClock = histories.filter(({ hasClock }) => hasClock);
  return Math.max(...(withClock.length > 0 ? withClock : histories).map((history) => history.now()));
}

const versionOf = (curves: readonly PlotCurve[]) => curves.reduce((sum, { history }) => sum + history.version, 0);

/** The samples of all curves at shared times, as uPlot needs them. A curve is undefined at the times of the others, which does not interrupt it. */
const dataOf = (curves: readonly PlotCurve[]) =>
  uPlot.join(
    curves.map(({ history }): uPlot.AlignedData => [history.times, history.values]),
    curves.map(() => [0, EXPAND_NULLS]),
  );

/**
 * Draws at least one curve with a time axis. All of them have the same range. The plot itself is only drawn again when it changed,
 * not when the view moves. Returns null when it is too small to draw.
 */
export function drawPlot({ ctx, scale: zoom }: Painter, id: string, curves: readonly PlotCurve[], area: Rect, style: PlotStyle): PlacedPlot | null {
  const { devicePixelRatio } = window;
  const scale = Math.min(zoom, MAX_PIXELS / devicePixelRatio / Math.max(area.width, area.height));
  const size = { width: Math.round(area.width * scale), height: Math.round(area.height * scale) };
  if (size.width < MIN_PIXELS || size.height < MIN_PIXELS) return null;

  const [{ history: first }] = curves;
  const ofHistory = plots.get(first) ?? new Map<string, Drawn>();
  plots.set(first, ofHistory);
  const colors = canvasColors();
  const looks = curves.map(({ lineColor, lineWidth, curve, maxGap }) => [lineColor, lineWidth, curve, maxGap]);
  const look = JSON.stringify([area.width, area.height, devicePixelRatio, style, looks, colors.muted, colors.grid]);
  let drawn = ofHistory.get(id);
  const isSame = drawn?.look === look && curves.every(({ history }, i) => history === drawn?.curves[i].history);
  // The next step of the time axis draws it sharp again.
  const isZooming = drawn !== undefined && drawn.scale !== scale && performance.now() - drawn.drawnAt < ZOOM_REDRAW_MS;
  if (!drawn || !isSame || (drawn.scale !== scale && !isZooming)) {
    const shown: Shown = { version: versionOf(curves), end: endOf(curves), values: drawn?.shown.values ?? null };
    drawn = { look, curves, scale, drawnAt: performance.now(), shown, plot: createPlot(curves, shown, size, scale, style, colors) };
    ofHistory.set(id, drawn);
  }
  const { plot, shown } = drawn;
  // Moves by whole pixels only. In between, every sample would be blurred a little differently each time, which looks restless.
  const timePerPixel = first.range / Math.max(1, plot.bbox.width);
  const end = Math.floor(endOf(curves) / timePerPixel) * timePerPixel;
  const version = versionOf(curves);
  if (end !== shown.end || version !== shown.version) {
    shown.end = end;
    shown.version = version;
    plot.batch(() => plot.setData(dataOf(curves)));
  }

  // Copied pixel by pixel unless it is stretched, because placing it between pixels would blur it.
  const { a, e: left, f: top } = ctx.getTransform();
  const { canvas } = plot.ctx;
  const stretch = zoom / drawn.scale;
  ctx.save();
  ctx.resetTransform();
  ctx.drawImage(canvas, Math.round(area.x * a + left), Math.round(area.y * a + top), canvas.width * stretch, canvas.height * stretch);
  ctx.restore();

  const pixels = devicePixelRatio * drawn.scale; // For each canvas unit, in the plot.
  const { bbox } = plot;
  const inside = { x: area.x + bbox.left / pixels, y: area.y + bbox.top / pixels, width: bbox.width / pixels, height: bbox.height / pixels };
  const { min = 0, max = 1 } = plot.scales.y;
  return {
    inside,
    timeAt: (x) => shown.end - first.range * (1 - (x - inside.x) / inside.width),
    xOf: (time) => area.x + plot.valToPos(time, "x", true) / pixels,
    yOf: (value) => area.y + plot.valToPos(value, "y", true) / pixels,
    decimals: Math.min(MAX_DECIMALS, decimalsOf((max - min) / 100)),
  };
}

function createPlot(
  curves: readonly PlotCurve[],
  shown: Shown,
  size: { width: number; height: number },
  scale: number,
  style: PlotStyle,
  colors: { readonly muted: string; readonly grid: string },
): uPlot {
  const fontSize = Math.max(1, Math.round(style.fontSize * scale)); // uPlot only reads whole numbers.
  const padX = style.padX * scale;
  const charWidth = CHAR_WIDTH * fontSize;
  const timeWidth = TIME_LENGTH * charWidth;
  const axis = { stroke: colors.muted, font: fontOf(fontSize), gap: fontSize * 0.7, ticks: { show: false }, grid: { stroke: colors.grid, width: 1 } };

  /** A time that would be cut off at the left is left out. */
  const formatTimes = (plot: uPlot, times: number[]) =>
    times.map((time) => (plot.valToPos(time, "x") - timeWidth / 2 < -padX / 2 ? null : formatTime(time)));

  const options: uPlot.Options = {
    ...size,
    ms: 1,
    legend: { show: false },
    cursor: { show: false },
    padding: [fontSize, padX, 0, padX],
    scales: {
      x: { range: () => [shown.end - curves[0].history.range, shown.end] },
      y: {
        range: (_, min, max) => style.limits ?? (min === null || max === null ? [null, null] : (shown.values = stableRange(shown.values, min, max))),
      },
    },
    axes: [
      { ...axis, size: fontSize * 2, space: timeWidth * 1.6, incrs: TIME_STEPS_MS, splits: wholeSteps, values: formatTimes },
      {
        ...axis,
        side: 1,
        size: (_, values) => Math.max(MIN_VALUE_LENGTH, ...(values ?? []).map((value) => value.length)) * charWidth + axis.gap,
        space: fontSize * 2.5,
        incrs: STEPS,
        values: (_, values, _axis, _space, step) => values.map((value) => value.toFixed(decimalsOf(step)) + style.unit),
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
        pxAlign: 0, // Rounding the samples to whole pixels makes a slow curve look jagged.
      })),
    ],
  };
  // In a batch it is drawn straight away, instead of after the schematic.
  const plot = new uPlot(options, dataOf(curves), (self, init) => self.batch(init));
  // Only removes its listeners on the window, which would keep it in memory forever. It can still draw.
  plot.destroy();
  return plot;
}

/** How many steps of a history the pointer may be away from a sample without a line. */
const DOT_REACH = 4;

type Samples = Pick<ChannelHistory, "times" | "values">;

/** Whether no line goes from the sample before `index` to the one at `index`. */
const isBroken = ({ times, values }: Samples, index: number, maxGap: number) =>
  index <= 0 || index >= times.length || values[index] === null || values[index - 1] === null || times[index] - times[index - 1] > maxGap;

/** Samples without a line on either side. They are drawn as dots, or they would not be visible at all. */
export const isolatedSamples = (samples: Samples, maxGap: number): number[] =>
  samples.values.flatMap((value, i) => (value !== null && isBroken(samples, i, maxGap) && isBroken(samples, i + 1, maxGap) ? [i] : []));

/** The sample closest to `time`. Null where the curve has no line, except right next to a sample. */
export function sampleAt(samples: Samples & { readonly step: number }, time: number, maxGap: number): { time: number; value: number } | null {
  const { times, values, step } = samples;
  const next = times.findIndex((other) => other >= time);
  const reach = isBroken(samples, next, maxGap) ? step * DOT_REACH : Infinity;
  const measured = values.flatMap((value, i) => (value === null ? [] : [{ time: times[i], value }]));
  return lowestBy(measured, (sample) => Math.abs(sample.time - time), reach) ?? null;
}

/** Adds the times without samples to the gaps that uPlot found, which are only those of the nulls. */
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

/** Exact multiples of `step`. By default uPlot counts from the start of the plot, which ends up just before or after a whole second. */
function wholeSteps(_plot: uPlot, _axis: number, min: number, max: number, step: number): number[] {
  const first = Math.ceil(min / step);
  return Array.from({ length: Math.max(0, Math.floor(max / step) - first + 1) }, (_, i) => (first + i) * step);
}

const twoDigits = (value: number) => String(value).padStart(2, "0");

/** In UTC, like the clock in the header. */
function formatTime(time: number): string {
  const date = new Date(time);
  return [date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds()].map(twoDigits).join(":");
}
