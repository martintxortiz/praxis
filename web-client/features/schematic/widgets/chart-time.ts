import { clamp } from "../../../lib/values.ts";
import { ChannelHistory, channelHistory, CLOCK_JUMP_MS, STEPS, type TimeSpan } from "../../channels/history.ts";
import { SpanLoader } from "../../channels/span-loader.ts";
import { clock } from "../../timeline/clock.ts";
import type { Timeline } from "../../timeline/timeline.ts";
import { pointInRect, type Point } from "../model/geometry.ts";
import type { PlacedPlot } from "./plot.ts";

const MIN_LIVE_DURATION_MS = 1000;
const LOAD_DELAY_MS = 150;
const LOAD_MARGIN = 0.5;
const MAX_LOAD_MARGIN = 4;
const REPLAY_AHEAD_MS = 10_000;
const KEPT_LIVE_RANGES = 2;
const MIN_WINDOW_MS = 1000;
// The last samples of a fixed window may arrive this long after its end.
const ARRIVAL_MS = 5000;

export const TIME_WINDOWS = ["sliding", "fixed"] as const;

// A sliding time axis is a number of seconds that ends at the shown moment. A fixed one always shows the same start and end.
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

// Only a sliding chart that is synced with the others can be zoomed.
export const isZoomable = ({ timeWindow, hasFixedTime }: TimeWindow & { readonly hasFixedTime: boolean }) => timeWindow === "sliding" && !hasFixedTime;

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
  liveRanges: readonly number[] = [];
  private readonly timeline?: Timeline;
  private wasLive = true;
  private lastDuration: number | null = null;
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

  constructor(onChange: () => void, timeline?: Timeline, watchLiveRanges = () => {}) {
    this.timeline = timeline;
    this.onChange = onChange;
    this.watchLiveRanges = watchLiveRanges;
  }

  get isLive() {
    return this.timeline?.isLive ?? true;
  }

  get at(): number | null {
    return this.timeline?.at ?? null;
  }

  get clock() {
    return clock.current;
  }

  // How much time the synced charts show, once the user has zoomed them.
  private get duration(): number | null {
    const duration = this.timeline?.duration ?? null;
    return duration !== null && this.isLive ? Math.max(duration, MIN_LIVE_DURATION_MS) : duration;
  }

  startFrame(pointed: { readonly id: string; readonly point: Point } | null) {
    this.cursor = pointed && this.timeAt(pointed.id, pointed.point);
    this.plots.clear();
    this.frameTime = Date.now();
    [this.valueRoom, this.nextValueRoom] = [this.nextValueRoom, 0];
    [this.clocks, this.nextClocks] = [this.nextClocks, []];
    const { isLive, duration } = this;
    const isBackLive = isLive && !this.wasLive;
    if (isBackLive) clearHistories(this.recorded);
    if (isBackLive || (isLive && duration !== this.lastDuration)) this.settleSoon();
    this.wasLive = isLive;
    this.lastDuration = duration;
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
    return isFixed ? ownRange : (this.duration ?? ownRange);
  }

  historyOf(channel: string, ownRange: number, isFixed = false): ChannelHistory | undefined {
    const live = isFixed ? channelHistory.get(channel, ownRange) : this.liveHistoryOf(channel, ownRange);
    const { at } = this;
    if (!live || at === null) return live;
    const range = this.rangeOf(ownRange, isFixed);
    const key = `${channel} ${ownRange} ${isFixed}`;
    const { history, loader } = this.recorded.get(key) ?? this.record(this.recorded, key, channel, live, { start: live.now() - range, end: live.now() });
    const span = { start: at - range, end: at };
    const ahead = this.timeline?.isPlaying ? REPLAY_AHEAD_MS * this.timeline.speed : 0;
    loader.need({ ...span, step: range / STEPS }, clamp(ahead, range * LOAD_MARGIN, range * MAX_LOAD_MARGIN));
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
    if (this.duration === null) return own;
    const loaded = this.liveRanges.map((range) => channelHistory.get(channel, range)).find((history) => history && history.version > 0);
    return loaded ?? own;
  }

  // Shows every chart as it was saved, at the same moment as before.
  reset() {
    this.stopMeasuring();
    this.timeline?.setDuration(null);
  }

  leave() {
    this.stopMeasuring();
    clearHistories(this.recorded);
    clearHistories(this.fixed);
    clearTimeout(this.timer);
    this.liveRanges = [];
  }

  // A live chart keeps ending now. Any other chart keeps the time under the pointer in its place.
  zoom(id: string, point: Point, factor: number) {
    const { timeline, at } = this;
    const time = this.timeAt(id, point);
    const plot = this.plots.get(id);
    if (!timeline || !plot || time === null) return;
    timeline.setDuration(plot.range * factor);
    if (at !== null && timeline.duration !== null) timeline.goTo(time + (at - time) * (timeline.duration / plot.range));
  }

  // A sliding chart moves with the pointer. In a fixed chart the shown moment goes to the pointer.
  drag(id: string, point: Point, isFixed: boolean): { readonly move: (x: number) => void; readonly cancel: () => void } | null {
    const { timeline, at } = this;
    const plot = this.plots.get(id);
    if (!timeline || !plot || this.timeAt(id, point) === null) return null;
    const from = at ?? timeline.now();
    return {
      move: (x) => timeline.goTo(isFixed ? plot.timeAt(x) : from + ((point.x - x) / plot.inside.width) * plot.range),
      cancel: () => (at === null ? timeline.goLive() : timeline.goTo(at)),
    };
  }

  seek(id: string, point: Point) {
    const time = this.timeAt(id, point);
    if (time !== null) this.timeline?.goTo(time);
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
    const { duration } = this;
    if (!this.isLive || duration === (this.liveRanges[0] ?? null)) return;
    this.liveRanges = duration === null ? [] : [duration, ...this.liveRanges].slice(0, KEPT_LIVE_RANGES);
    this.watchLiveRanges();
  }
}

function clearHistories(histories: Map<string, RecordedHistory>) {
  for (const { loader } of histories.values()) loader.stop();
  histories.clear();
}
