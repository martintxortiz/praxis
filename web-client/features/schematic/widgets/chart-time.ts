import { clamp } from "../../../lib/values.ts";
import { ChannelHistory, channelHistory, CLOCK_JUMP_MS, STEPS, type TimeSpan } from "../../channels/history.ts";
import { SpanLoader } from "../../channels/span-loader.ts";
import { timeline } from "../../timeline/timeline.ts";
import { pointInRect, type Point } from "../model/geometry.ts";
import { LIMITS } from "../model/style.ts";
import type { PlacedPlot } from "./plot.ts";

const MIN_RANGE_MS = 100;
const MIN_LIVE_RANGE_MS = 1000;
const MAX_RANGE_MS = LIMITS.timeRange[1] * 1000;
const LOAD_DELAY_MS = 150;
const LOAD_MARGIN = 0.5;
const MAX_LOAD_MARGIN = 4;
const REPLAY_AHEAD_MS = 10_000;
const STICKS_TO_NOW = 0.02;
const KEPT_LIVE_RANGES = 2;
const MIN_WINDOW_MS = 1000;
// The last samples of a fixed window may arrive this long after its end.
const ARRIVAL_MS = 5000;

export const TIME_WINDOWS = ["sliding", "fixed"] as const;

// A sliding window is a number of seconds that ends at the shown time. A fixed one always shows the same start and end.
export interface TimeWindow {
  readonly timeWindow: (typeof TIME_WINDOWS)[number];
  readonly timeRange: number;
  readonly startTime: number;
  readonly endTime: number;
}

export function fixedSpan({ timeWindow, startTime, endTime }: TimeWindow): TimeSpan | null {
  if (timeWindow !== "fixed") return null;
  const start = Math.min(startTime, endTime);
  return { start, end: Math.max(startTime, endTime, start + MIN_WINDOW_MS) };
}

// An open window still gets live samples, because its end is not reached yet.
export const isOpen = ({ end }: TimeSpan) => end > Date.now() - ARRIVAL_MS;
export const openRange = ({ start, end }: TimeSpan) => end - start + ARRIVAL_MS;

interface RecordedHistory {
  readonly history: ChannelHistory;
  readonly loader: SpanLoader;
}

export class ChartTime {
  cursor: number | null = null;
  measured: TimeSpan | null = null;
  private range: number | null = null;
  liveRanges: readonly number[] = [];
  private now = 0;
  private wasLive = true;
  // All charts leave the same room for their values and end at the same time, so their time ticks line up.
  // A frame uses what the charts needed in the frame before, because the first chart is drawn before the others are known.
  valueRoom = 0;
  private nextValueRoom = 0;
  private frameTime = Date.now();
  private clocks: readonly number[] = [];
  private nextClocks: number[] = [];
  private readonly plots = new Map<string, PlacedPlot>();
  private readonly recorded = new Map<string, RecordedHistory>();
  private readonly fixed = new Map<string, RecordedHistory>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly onChange: () => void;
  private readonly watchLiveRanges: () => void;

  constructor(onChange: () => void, watchLiveRanges = () => {}) {
    this.onChange = onChange;
    this.watchLiveRanges = watchLiveRanges;
  }

  get isLive() {
    return timeline.isLive;
  }

  get clock() {
    return timeline.clock;
  }

  startFrame(pointed: { readonly id: string; readonly point: Point } | null) {
    this.cursor = pointed && this.timeAt(pointed.id, pointed.point);
    this.plots.clear();
    this.frameTime = Date.now();
    [this.valueRoom, this.nextValueRoom] = [this.nextValueRoom, 0];
    [this.clocks, this.nextClocks] = [this.nextClocks, []];
    if (this.isLive && !this.wasLive) {
      clearHistories(this.recorded);
      this.keepLiveRange();
      this.settleSoon();
    }
    this.wasLive = this.isLive;
  }

  place(id: string, plot: PlacedPlot) {
    this.plots.set(id, plot);
    if (plot.valueRoom > this.nextValueRoom) this.nextValueRoom = plot.valueRoom;
    if (plot.valueRoom > this.valueRoom) this.onChange();
  }

  // The time at the right edge of a chart. A device whose clock is far off keeps its own time, or its chart would be empty.
  endOf(histories: readonly ChannelHistory[]): number {
    const withClock = histories.filter(({ hasClock }) => hasClock);
    const own = Math.max(...(withClock.length > 0 ? withClock : histories).map((history) => history.now(this.frameTime)));
    if (!this.isLive) return own;
    const clock = own - this.frameTime;
    if (withClock.length > 0) this.nextClocks.push(clock);
    const near = this.clocks.filter((other) => Math.abs(other - clock) < CLOCK_JUMP_MS);
    return near.length > 0 ? this.frameTime + Math.max(...near) : own;
  }

  timeAt(id: string, point: Point): number | null {
    const plot = this.plots.get(id);
    return plot && pointInRect(point, plot.inside) ? plot.timeAt(point.x) : null;
  }

  rangeOf(ownRange: number, isFixed = false): number {
    return isFixed ? ownRange : (this.range ?? ownRange);
  }

  historyOf(channel: string, ownRange: number, isFixed = false): ChannelHistory | undefined {
    const live = isFixed ? channelHistory.get(channel, ownRange) : this.liveHistoryOf(channel, ownRange);
    if (live) this.now = Math.max(this.now, live.now());
    const { at } = timeline;
    if (!live || at === null) return live;
    const range = this.rangeOf(ownRange, isFixed);
    const key = `${channel} ${ownRange} ${isFixed}`;
    const { history, loader } = this.recorded.get(key) ?? this.record(this.recorded, key, channel, live, { start: live.now() - range, end: live.now() });
    const span = { start: at - range, end: at };
    const length = span.end - span.start;
    const ahead = timeline.isPlaying ? REPLAY_AHEAD_MS * timeline.speed : 0;
    loader.need({ ...span, step: length / STEPS }, clamp(ahead, length * LOAD_MARGIN, length * MAX_LOAD_MARGIN));
    // Until there are samples of the new time, the chart shows the newest time that is loaded. So a fast scrub does not empty it.
    if (loader.covers(span) || history.times.length === 0 || history.hasSamplesIn(span)) history.stopAt(span);
    return history;
  }

  // The samples of a fixed window. A chart keeps its last samples until those of a new window are loaded.
  historyIn(id: string, channel: string, span: TimeSpan): ChannelHistory | undefined {
    if (!channel) return undefined;
    const live = channelHistory.get(channel, openRange(span));
    if (live && isOpen(span)) return live;
    const key = `${id} ${channel}`;
    const length = span.end - span.start;
    const { history, loader } = this.fixed.get(key) ?? this.record(this.fixed, key, channel, live ?? new ChannelHistory(length), span);
    loader.need({ ...span, step: length / STEPS }, 0);
    if (loader.covers(span)) history.stopAt(span);
    return history;
  }

  private record(into: Map<string, RecordedHistory>, key: string, channel: string, live: ChannelHistory, span: TimeSpan): RecordedHistory {
    const history = live.stoppedCopy(span);
    const loader = new SpanLoader(
      (span, signal) => channelHistory.loadInto(history, channel, span, signal),
      (needed) => {
        history.stopAt(needed);
        this.onChange();
      },
    );
    const entry = { history, loader };
    into.set(key, entry);
    return entry;
  }

  private liveHistoryOf(channel: string, ownRange: number): ChannelHistory | undefined {
    const own = channelHistory.get(channel, ownRange);
    const loaded = this.liveRanges.map((range) => channelHistory.get(channel, range)).find((history) => history && history.version > 0);
    return loaded ?? own;
  }

  private moveTo(end: number | null, shownRange: number) {
    if (end !== null && end < this.now - shownRange * STICKS_TO_NOW) timeline.goTo(end);
    else {
      this.keepLiveRange();
      timeline.goLive();
    }
    this.settleSoon();
    this.onChange();
  }

  private keepLiveRange() {
    if (this.range !== null) this.range = Math.max(this.range, MIN_LIVE_RANGE_MS);
  }

  resetRange() {
    this.stopMeasuring();
    if (this.range === null) return;
    this.range = null;
    this.leave();
    this.watchLiveRanges();
    this.onChange();
  }

  reset() {
    this.resetRange();
    timeline.goLive();
  }

  leave() {
    this.measured = null;
    clearHistories(this.recorded);
    clearHistories(this.fixed);
    clearTimeout(this.timer);
    this.liveRanges = this.range === null ? [] : [this.range];
  }

  zoom(id: string, point: Point, factor: number) {
    const time = this.timeAt(id, point);
    const plot = this.plots.get(id);
    if (time === null || !plot) return;
    const end = timeline.at;
    const range = Math.round(clamp(plot.range * factor, MIN_RANGE_MS, MAX_RANGE_MS));
    this.range = range;
    this.moveTo(end === null ? null : time + (end - time) * (range / plot.range), range);
  }

  pan(id: string, point: Point): { readonly move: (x: number) => void; readonly cancel: () => void } | null {
    const plot = this.plots.get(id);
    if (!plot || this.timeAt(id, point) === null) return null;
    const { range, inside } = plot;
    const before = timeline.at;
    const from = before ?? this.now;
    return {
      move: (x) => {
        const by = ((point.x - x) / inside.width) * range;
        this.moveTo(before === null && by > -range * STICKS_TO_NOW ? null : from + by, range);
      },
      cancel: () => this.moveTo(before, range),
    };
  }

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

  private settleSoon() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.settleLive(), LOAD_DELAY_MS);
  }

  private settleLive() {
    if (!this.isLive || this.range === null || this.range === this.liveRanges[0]) return;
    this.liveRanges = [this.range, ...this.liveRanges].slice(0, KEPT_LIVE_RANGES);
    this.watchLiveRanges();
  }
}

function clearHistories(histories: Map<string, RecordedHistory>) {
  for (const { loader } of histories.values()) loader.stop();
  histories.clear();
}
