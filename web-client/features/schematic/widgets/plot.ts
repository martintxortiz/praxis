import uPlot from "uplot";
import type { ChannelHistory } from "../../channels/history.ts";
import type { Rect } from "../model/geometry.ts";
import { COLORS } from "../model/style.ts";
import { fontOf } from "../model/text.ts";
import type { Painter } from "./painter.ts";
import { STEPS, decimalsOf, stableRange, type Range } from "./plot-scale.ts";

export const CURVES = ["linear", "smooth", "step"] as const;

interface PlotStyle {
  readonly lineColor: string;
  readonly lineWidth: number;
  readonly curve: (typeof CURVES)[number];
  /** The line is interrupted where samples are more milliseconds apart than this. */
  readonly maxGap: number;
  readonly fontSize: number;
  /** Empty space at the left and right. */
  readonly padX: number;
}

const GRID_COLOR = "#2b2b2b";
const MIN_PIXELS = 8;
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
  /** Pixels per canvas unit that it was drawn with. */
  readonly scale: number;
  readonly drawnAt: number;
  readonly plot: uPlot;
  readonly shown: Shown;
}

/** What the plot currently shows. */
interface Shown {
  version: number;
  /** Time at the right edge. */
  end: number;
  values: Range | null;
}

/** The plot of each chart, by the id of its widget. It is drawn on a canvas of its own that is not on the page. */
const plots = new WeakMap<ChannelHistory, Map<string, Drawn>>();

/** Draws the history of a channel with a time axis. The plot itself is only drawn again when it changed, not when the view moves. */
export function drawPlot({ ctx, scale: zoom }: Painter, id: string, history: ChannelHistory, area: Rect, style: PlotStyle) {
  const { devicePixelRatio } = window;
  const scale = Math.min(zoom, MAX_PIXELS / devicePixelRatio / Math.max(area.width, area.height));
  const size = { width: Math.round(area.width * scale), height: Math.round(area.height * scale) };
  if (size.width < MIN_PIXELS || size.height < MIN_PIXELS) return;

  const ofHistory = plots.get(history) ?? new Map<string, Drawn>();
  plots.set(history, ofHistory);
  const look = JSON.stringify([area.width, area.height, devicePixelRatio, style]);
  let drawn = ofHistory.get(id);
  // The next step of the time axis draws it sharp again.
  const isZooming = drawn !== undefined && drawn.scale !== scale && performance.now() - drawn.drawnAt < ZOOM_REDRAW_MS;
  if (drawn?.look !== look || (drawn.scale !== scale && !isZooming)) {
    const shown: Shown = { version: history.version, end: history.now(), values: drawn?.shown.values ?? null };
    drawn = { look, scale, drawnAt: performance.now(), shown, plot: createPlot(history, shown, size, scale, style) };
    ofHistory.set(id, drawn);
  }
  const { plot, shown } = drawn;
  // Moves by whole pixels only. In between, every sample would be blurred a little differently each time, which looks restless.
  const timePerPixel = history.range / Math.max(1, plot.bbox.width);
  const end = Math.floor(history.now() / timePerPixel) * timePerPixel;
  if (end !== shown.end || history.version !== shown.version) {
    shown.end = end;
    shown.version = history.version;
    plot.batch(() => plot.setData([history.times, history.values]));
  }

  // Copied pixel by pixel unless it is stretched, because placing it between pixels would blur it.
  const { a, e: left, f: top } = ctx.getTransform();
  const { canvas } = plot.ctx;
  const stretch = zoom / drawn.scale;
  ctx.save();
  ctx.resetTransform();
  ctx.drawImage(canvas, Math.round(area.x * a + left), Math.round(area.y * a + top), canvas.width * stretch, canvas.height * stretch);
  ctx.restore();
}

function createPlot(history: ChannelHistory, shown: Shown, size: { width: number; height: number }, scale: number, style: PlotStyle): uPlot {
  const fontSize = Math.max(1, Math.round(style.fontSize * scale)); // uPlot only reads whole numbers.
  const padX = style.padX * scale;
  const charWidth = CHAR_WIDTH * fontSize;
  const timeWidth = TIME_LENGTH * charWidth;
  const axis = { stroke: COLORS.muted, font: fontOf(fontSize), gap: fontSize * 0.7, ticks: { show: false }, grid: { stroke: GRID_COLOR, width: 1 } };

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
      x: { range: () => [shown.end - history.range, shown.end] },
      y: { range: (_, min, max) => (min === null || max === null ? [null, null] : (shown.values = stableRange(shown.values, min, max))) },
    },
    axes: [
      { ...axis, size: fontSize * 2, space: timeWidth * 1.6, incrs: TIME_STEPS_MS, splits: wholeSteps, values: formatTimes },
      {
        ...axis,
        side: 1,
        size: (_, values) => Math.max(MIN_VALUE_LENGTH, ...(values ?? []).map((value) => value.length)) * charWidth + axis.gap,
        space: fontSize * 2.5,
        incrs: STEPS,
        values: (_, values, _axis, _space, step) => values.map((value) => value.toFixed(decimalsOf(step))),
      },
    ],
    series: [
      {},
      {
        stroke: style.lineColor,
        width: Math.max(1 / window.devicePixelRatio, style.lineWidth * scale),
        paths: pathsOf(style.curve),
        gaps: (plot, _series, first, last, gaps) => addTimeGaps(plot, history, style.maxGap, first, last, gaps),
        points: { show: false, filter: () => isolatedSamples(history, style.maxGap), fill: style.lineColor },
        pxAlign: 0, // Rounding the samples to whole pixels makes a slow curve look jagged.
      },
    ],
  };
  // In a batch it is drawn straight away, instead of after the schematic.
  const plot = new uPlot(options, [history.times, history.values], (self, init) => self.batch(init));
  // Only removes its listeners on the window, which would keep it in memory forever. It can still draw.
  plot.destroy();
  return plot;
}

type Samples = Pick<ChannelHistory, "times" | "values">;

/** Whether no line goes from the sample before `index` to the one at `index`. */
const isBroken = ({ times, values }: Samples, index: number, maxGap: number) =>
  index <= 0 || index >= times.length || values[index] === null || values[index - 1] === null || times[index] - times[index - 1] > maxGap;

/** Samples without a line on either side. They are drawn as dots, or they would not be visible at all. */
export const isolatedSamples = (samples: Samples, maxGap: number): number[] =>
  samples.values.flatMap((value, i) => (value !== null && isBroken(samples, i, maxGap) && isBroken(samples, i + 1, maxGap) ? [i] : []));

/** Adds the times without samples to the gaps that uPlot found, which are only those of the nulls. */
function addTimeGaps(plot: uPlot, { times, values }: Samples, maxGap: number, first: number, last: number, gaps: uPlot.Series.Gaps) {
  const count = gaps.length;
  for (let i = first + 1; i <= last; i++) {
    if (values[i] === null || values[i - 1] === null || times[i] - times[i - 1] <= maxGap) continue;
    gaps.push([plot.valToPos(times[i - 1], "x", true), plot.valToPos(times[i], "x", true)]);
  }
  return gaps.length > count ? gaps.sort(([a], [b]) => a - b) : gaps;
}

function pathsOf(curve: PlotStyle["curve"]): uPlot.Series.PathBuilder {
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
