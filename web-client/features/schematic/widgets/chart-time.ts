import { clamp } from "../../../lib/values.ts";
import { ChannelHistory, channelHistory, CLOCK_JUMP_MS, DELAY_MS, STEPS, type TimeSpan } from "../../channels/history.ts";
import { SpanLoader } from "../../channels/span-loader.ts";
import { clock } from "../../timeline/clock.ts";
import { DAY, SECOND, type Timeline } from "../../timeline/timeline.ts";
import { pointInRect, type Point } from "../model/geometry.ts";
import type { PlacedPlot } from "./plot.ts";
import type { Range } from "./plot-scale.ts";

const AUTOMATIC_MS = 30 * SECOND;
const LENGTH_LIMITS = [100, 366 * DAY] as const;
// Live samples stay in memory, so a live chart shows at most a day of them.
const LIVE_LENGTH_LIMITS = [SECOND, DAY] as const;
const LOAD_DELAY_MS = 150;
const LOAD_MARGIN = 1.5;
const MAX_LOAD_MARGIN = 4;
const REPLAY_AHEAD_MS = 10_000;
const KEPT_LIVE_LENGTHS = 2;
const MIN_WINDOW_MS = 1000;
const MIN_BOX_PIXELS = 4;
// The last samples of a fixed window may arrive this long after its end.
const ARRIVAL_MS = 5000;

export const TIME_WINDOWS = ["automatic", "sliding", "fixed"] as const;
export const PLAYHEADS = ["center", "right"] as const;

// Automatic shows the last 30 seconds of live data, or the full range that the user chose on the timeline.
// Sliding keeps the shown moment at one place in the chart. Fixed always shows the same start and end.
export interface TimeWindow {
  readonly timeWindow: (typeof TIME_WINDOWS)[number];
  readonly timeRange: number;
  readonly playhead: (typeof PLAYHEADS)[number];
  readonly startTime: number;
  readonly endTime: number;
}

export interface TimedChart extends TimeWindow {
  readonly id: string;
  // Saved under this name since before a chart could be zoomed. It means that the chart is not synced with the others.
  readonly hasFixedTime: boolean;
}

// The time that a chart shows. Without an end it ends now and moves along.
interface View {
  readonly length: number;
  readonly end: number | null;
  // A fixed chart does not follow the timeline.
  readonly isStill?: boolean;
}

export type ChartTool = "inspect" | "zoom";

interface Box {
  readonly id: string;
  readonly from: Point;
  readonly to: Point;
}

export function fixedSpan({ timeWindow, startTime, endTime }: TimeWindow): TimeSpan | null {
  if (timeWindow !== "fixed") return null;
  const start = Math.min(startTime, endTime);
  return { start, end: Math.max(startTime, endTime, start + MIN_WINDOW_MS) };
}

const isSynced = ({ timeWindow, hasFixedTime }: TimedChart) => timeWindow !== "fixed" && !hasFixedTime;
const viewKey = (w: TimedChart) => (isSynced(w) ? "" : w.id);
const lengthOf = ({ timeWindow, timeRange }: TimeWindow) => (timeWindow === "sliding" ? timeRange * SECOND : AUTOMATIC_MS);

// An open window still gets live samples, because its end is not reached yet.
const isOpen = ({ end }: TimeSpan) => end > Date.now() - ARRIVAL_MS;
const openLength = ({ start, end }: TimeSpan) => within(end - start + ARRIVAL_MS, LIVE_LENGTH_LIMITS);

const within = (ms: number, [min, max]: readonly [number, number]) => clamp(ms, min, max);

interface RecordedHistory {
  readonly history: ChannelHistory;
  readonly loader: SpanLoader;
}

export class ChartTime {
  // The time under the pointer. Every chart marks it.
  cursor: number | null = null;
  measured: TimeSpan | null = null;
  tool: { readonly id: string; readonly kind: ChartTool } | null = null;
  box: Box | null = null;
  private readonly timeline?: Timeline;
  private automatic: View = { length: AUTOMATIC_MS, end: null };
  // What the user zoomed or moved, for each chart. The synced charts share one view under an empty name.
  private readonly views = new Map<string, View>();
  private readonly values = new Map<string, Range>();
  // Undefined until the first frame.
  private lastAt: number | null | undefined;
  private lastSeeks = 0;
  // All charts leave the same room for their values and end at the same time, so their time ticks line up.
  // A frame uses what the charts needed in the frame before, because the first chart is drawn before the others are known.
  valueRoom = 0;
  private nextValueRoom = 0;
  private frameTime = Date.now();
  private clocks: readonly number[] = [];
  private nextClocks: number[] = [];
  private readonly plots = new Map<string, PlacedPlot>();
  private readonly recorded = new Map<string, RecordedHistory>();
  // The lengths of live samples that a zoom needs, newest first.
  private liveLengths = new Map<string, readonly number[]>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly onChange: () => void;
  private readonly watchLive: () => void;
  private readonly listeners = new Set<() => void>();

  constructor(onChange: () => void, timeline?: Timeline, watchLive = () => {}) {
    this.timeline = timeline;
    this.onChange = onChange;
    this.watchLive = watchLive;
  }

  // For the buttons of a chart, which show its tool and whether its view can be reset.
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  private changed() {
    this.onChange();
    for (const listener of this.listeners) listener();
  }

  get isLive() {
    return this.timeline?.isLive ?? true;
  }

  get at(): number | null {
    return this.timeline?.at ?? null;
  }

  // The time that the line in a chart marks.
  get moment(): number {
    return this.at ?? this.now();
  }

  get clock() {
    return clock.current;
  }

  private now() {
    return this.timeline?.now() ?? Date.now() - DELAY_MS;
  }

  startFrame(pointed: { readonly id: string; readonly point: Point } | null) {
    const time = pointed && this.timeAt(pointed.id, pointed.point);
    if (pointed) this.timeline?.point(time);
    this.cursor = this.timeline ? this.timeline.pointed : time;
    this.plots.clear();
    this.frameTime = Date.now();
    [this.valueRoom, this.nextValueRoom] = [this.nextValueRoom, 0];
    [this.clocks, this.nextClocks] = [this.nextClocks, []];
    this.follow();
  }

  // Keeps the shown moment in sight. A pause leaves the charts as they are, and a replay moves them once its line reaches the edge.
  // A chart that the user moved away from the replay waits there until the next moment is chosen.
  private follow() {
    const { at, lastAt } = this;
    const seeks = this.timeline?.seeks ?? 0;
    if (at === lastAt && seeks === this.lastSeeks) return;
    const isSeek = seeks !== this.lastSeeks;
    const pausedAt = lastAt === null ? Math.max(at ?? 0, this.timeline?.window.end ?? 0) : (at ?? 0);
    const next = (view: View): View => {
      if (view.isStill) return view;
      if (at === null) return { ...view, end: null };
      const { length } = view;
      const end = view.end ?? pausedAt;
      const wasInSight = view.end === null || (typeof lastAt === "number" && lastAt <= end && lastAt >= end - length);
      return { ...view, end: isSeek || wasInSight ? clamp(end, at, at + length) : end };
    };
    this.automatic = next(this.automatic);
    for (const [key, view] of this.views) this.views.set(key, next(view));
    if (at === null) {
      this.stopRecorded();
      this.settleSoon();
    }
    this.lastAt = at;
    this.lastSeeks = seeks;
  }

  place(id: string, plot: PlacedPlot) {
    this.plots.set(id, plot);
    if (plot.valueRoom > this.nextValueRoom) this.nextValueRoom = plot.valueRoom;
    if (plot.valueRoom > this.valueRoom) this.onChange();
  }

  // The time at the right edge of a live chart. A device whose clock is far off keeps its own time, or its chart would be empty.
  endOf(histories: readonly ChannelHistory[]): number {
    const withClock = histories.filter(({ hasClock }) => hasClock);
    const own = Math.max(...(withClock.length > 0 ? withClock : histories).map((history) => history.now(this.frameTime)));
    const clock = own - this.frameTime;
    if (withClock.length > 0) this.nextClocks.push(clock);
    const near = this.clocks.filter((other) => Math.abs(other - clock) < CLOCK_JUMP_MS);
    return near.length > 0 ? this.frameTime + Math.max(...near) : own;
  }

  timeAt(id: string, point: Point): number | null {
    const plot = this.plots.get(id);
    return plot && pointInRect(point, plot.inside) ? plot.timeAt(point.x) : null;
  }

  viewOf(w: TimedChart): View {
    return this.views.get(viewKey(w)) ?? this.savedView(w);
  }

  // What the chart shows until the user zooms or moves it.
  private savedView(w: TimedChart): View {
    const { at } = this;
    const span = fixedSpan(w);
    if (span) return { length: span.end - span.start, end: span.end, isStill: true };
    const length = lengthOf(w);
    if (w.timeWindow === "sliding") return { length, end: at === null ? null : w.playhead === "center" ? at + length / 2 : at };
    const recording = this.timeline?.recording;
    return recording ? { length: recording.end - recording.start, end: recording.end } : this.automatic;
  }

  // The range of values that the user zoomed or moved to.
  valuesOf = (id: string): Range | null => this.values.get(id) ?? null;

  historyOf(w: TimedChart, channel: string): ChannelHistory | undefined {
    if (!channel) return undefined;
    const { length, end } = this.viewOf(w);
    const key = `${w.id} ${channel}`;
    if (end === null) {
      this.forget(key);
      return this.liveHistoryOf(w, channel, length);
    }
    const span = { start: end - length, end };
    const live = channelHistory.get(channel, w.timeWindow === "fixed" ? openLength(span) : lengthOf(w));
    if (live && this.isOpenFixed(w)) return live;
    const { history, loader } = this.recorded.get(key) ?? this.record(key, channel, live, span);
    const ahead = this.timeline?.isPlaying ? REPLAY_AHEAD_MS * this.timeline.speed : 0;
    loader.need({ ...span, step: length / STEPS }, clamp(ahead, length * LOAD_MARGIN, length * MAX_LOAD_MARGIN));
    // Until there are samples of the new time, the chart shows the newest time that is loaded. So a fast scrub does not empty it.
    if (loader.covers(span) || history.times.length === 0 || history.hasSamplesIn(span)) history.stopAt(span);
    return history;
  }

  // A fixed chart whose end is not reached yet shows live samples, unless the user zoomed or moved it.
  isOpenFixed(w: TimedChart): boolean {
    const span = fixedSpan(w);
    return span !== null && isOpen(span) && !this.views.has(w.id);
  }

  // Starts with the live samples, which stay in the chart until the first recorded ones are there.
  private record(key: string, channel: string, live: ChannelHistory | undefined, span: TimeSpan): RecordedHistory {
    const length = span.end - span.start;
    const history = live ? live.stoppedCopy({ start: live.now() - length, end: live.now() }) : new ChannelHistory(length).stoppedCopy(span);
    const loader = new SpanLoader(
      (span, signal) => channelHistory.loadInto(history, channel, span, signal),
      (needed) => {
        history.stopAt(needed);
        this.onChange();
      },
    );
    const entry = { history, loader };
    this.recorded.set(key, entry);
    return entry;
  }

  private liveHistoryOf(w: TimedChart, channel: string, length: number): ChannelHistory | undefined {
    const own = channelHistory.get(channel, lengthOf(w));
    if (length === lengthOf(w)) return own;
    const zoomed = this.zoomedLengths(w).map((other) => channelHistory.get(channel, other));
    return zoomed.find((history) => history && history.version > 0) ?? own;
  }

  private zoomedLengths = (w: TimedChart) => this.liveLengths.get(viewKey(w)) ?? [];

  // The lengths of live samples that a chart needs.
  liveLengthsOf = (w: TimedChart): readonly number[] => {
    const span = fixedSpan(w);
    if (span) return isOpen(span) ? [openLength(span)] : [];
    return [lengthOf(w), ...this.zoomedLengths(w)];
  };

  private show(w: TimedChart, view: View) {
    const isStill = w.timeWindow === "fixed";
    // A live chart that is moved back to now goes on from there.
    const isAtNow = this.isLive && !isStill && view.end !== null && view.end >= this.now();
    this.views.set(viewKey(w), { length: view.length, end: isAtNow ? null : view.end, isStill });
    this.settleSoon();
    this.changed();
  }

  canReset = (w: TimedChart) => this.views.has(viewKey(w)) || this.values.has(w.id);

  // Shows a chart and those synced with it as they were saved. The shown moment stays.
  reset(w: TimedChart) {
    this.views.delete(viewKey(w));
    this.values.delete(w.id);
    this.restart();
    this.stopMeasuring();
  }

  resetAll() {
    if (this.views.size === 0 && this.values.size === 0 && !this.tool && !this.measured) return;
    this.views.clear();
    this.values.clear();
    this.tool = this.measured = this.box = null;
    this.restart();
  }

  private restart() {
    this.automatic = { length: AUTOMATIC_MS, end: this.at };
    this.settleSoon();
    this.changed();
  }

  leave() {
    this.resetAll();
    this.stopRecorded();
    clearTimeout(this.timer);
    this.liveLengths.clear();
    this.automatic = { length: AUTOMATIC_MS, end: null };
    this.lastAt = undefined;
  }

  // The time under the pointer keeps its place. A live chart keeps ending now instead.
  zoom(w: TimedChart, point: Point, factor: number) {
    const plot = this.plots.get(w.id);
    if (!plot) return;
    const view = this.viewOf(w);
    if (view.end === null) return this.show(w, { length: within(view.length * factor, LIVE_LENGTH_LIMITS), end: null });
    const length = within(view.length * factor, LENGTH_LIMITS);
    const time = plot.timeAt(clamp(point.x, plot.inside.x, plot.inside.x + plot.inside.width));
    const end = time + (view.end - time) * (length / view.length);
    this.show(w, { length, end: Math.min(end, Math.max(view.end, this.now())) });
  }

  zoomValues({ id }: TimedChart, point: Point, factor: number) {
    const plot = this.plots.get(id);
    if (!plot) return;
    const value = plot.valueAt(clamp(point.y, plot.inside.y, plot.inside.y + plot.inside.height));
    const [min, max] = plot.values;
    const nextMin = value - (value - min) * factor;
    const nextMax = value + (max - value) * factor;
    const limit = Math.max(Math.abs(nextMin), Math.abs(nextMax)) * 1e-10;
    if (!Number.isFinite(nextMin) || !Number.isFinite(nextMax) || nextMax - nextMin <= limit || Math.abs(nextMin) > 1e100 || Math.abs(nextMax) > 1e100) return;
    this.values.set(id, [nextMin, nextMax]);
    this.changed();
  }

  // Moves a chart along its time, and along its values once those are zoomed. The shown moment stays.
  pan(w: TimedChart, point: Point): { readonly move: (to: Point) => void; readonly cancel: () => void } | null {
    const plot = this.plots.get(w.id);
    if (!plot || !pointInRect(point, plot.inside)) return null;
    const { inside } = plot;
    const key = viewKey(w);
    const before = this.views.get(key);
    const { length, end } = this.viewOf(w);
    const from = end ?? plot.timeAt(inside.x + inside.width);
    const values = this.valuesOf(w.id);
    const move = (to: Point) => {
      if (values) {
        const by = ((to.y - point.y) / inside.height) * (values[1] - values[0]);
        this.values.set(w.id, [values[0] + by, values[1] + by]);
      }
      this.show(w, { length, end: Math.min(from + ((point.x - to.x) / inside.width) * length, Math.max(from, this.now())) });
    };
    const cancel = () => {
      if (before) this.views.set(key, before);
      else this.views.delete(key);
      if (values) this.values.set(w.id, values);
      this.changed();
    };
    return { move, cancel };
  }

  // Marks a box in a chart. The chart then shows only that part.
  zoomToBox(w: TimedChart, from: Point): { readonly move: (to: Point) => void; readonly drop: () => void; readonly cancel: () => void } | null {
    const plot = this.plots.get(w.id);
    if (!plot || !pointInRect(from, plot.inside)) return null;
    const { x, y, width, height } = plot.inside;
    const cancel = () => {
      this.box = null;
      this.changed();
    };
    return {
      move: (to) => {
        this.box = { id: w.id, from, to: { x: clamp(to.x, x, x + width), y: clamp(to.y, y, y + height) } };
        this.changed();
      },
      drop: () => {
        const { box } = this;
        cancel();
        if (!box) return;
        const [left, right] = [box.from.x, box.to.x].sort((a, b) => a - b);
        const [top, bottom] = [box.from.y, box.to.y].sort((a, b) => a - b);
        if (right - left < MIN_BOX_PIXELS || bottom - top < MIN_BOX_PIXELS) return;
        const [start, end] = [plot.timeAt(left), plot.timeAt(right)];
        this.values.set(w.id, [plot.valueAt(bottom), plot.valueAt(top)]);
        this.show(w, { length: within(end - start, LENGTH_LIMITS), end });
        this.useTool(null);
      },
      cancel,
    };
  }

  seek(id: string, point: Point) {
    const time = this.timeAt(id, point);
    if (time !== null) this.timeline?.goTo(time);
  }

  // Which part of a chart a point is in.
  partAt(id: string, point: Point): "plot" | "times" | "values" | null {
    const inside = this.plots.get(id)?.inside;
    if (!inside) return null;
    if (point.y > inside.y + inside.height) return "times";
    return point.x < inside.x ? "values" : "plot";
  }

  useTool(tool: { readonly id: string; readonly kind: ChartTool } | null) {
    this.tool = tool;
    this.measured = null;
    this.changed();
  }

  toolOf = (id: string): ChartTool | null => (this.tool?.id === id ? this.tool.kind : null);

  measure(id: string, point: Point): ((x: number) => void) | null {
    const from = this.timeAt(id, point);
    if (from === null) return null;
    return (x) => {
      const plot = this.plots.get(id);
      if (!plot) return;
      const to = plot.timeAt(clamp(x, plot.inside.x, plot.inside.x + plot.inside.width));
      this.measured = { start: Math.min(from, to), end: Math.max(from, to) };
      this.onChange();
    };
  }

  stopMeasuring() {
    if (!this.measured) return;
    this.measured = null;
    this.onChange();
  }

  // Escape first removes what was measured, and then leaves the tool.
  escape() {
    if (this.measured) this.stopMeasuring();
    else if (this.tool) this.useTool(null);
  }

  private stopRecorded() {
    for (const key of [...this.recorded.keys()]) this.forget(key);
  }

  private forget(key: string) {
    this.recorded.get(key)?.loader.stop();
    this.recorded.delete(key);
  }

  private settleSoon() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.settleLive(), LOAD_DELAY_MS);
  }

  // Asks for the live samples of a zoom once it ends. The old ones stay until the new ones are there.
  private settleLive() {
    if (!this.isLive) return;
    const next = new Map<string, readonly number[]>();
    for (const [key, { length, end }] of this.views) {
      if (end === null) next.set(key, [...new Set([length, ...(this.liveLengths.get(key) ?? [])])].slice(0, KEPT_LIVE_LENGTHS));
    }
    const isSame = next.size === this.liveLengths.size && [...next].every(([key, [length]]) => this.liveLengths.get(key)?.[0] === length);
    if (isSame) return;
    this.liveLengths = next;
    this.watchLive();
  }
}
