import { timeline } from "../timeline/timeline.ts";
import { fetchValues, notifyFailure, STEPS, type Sample, type TimeSpan } from "./history.ts";
import { STALE_MS } from "./live.ts";
import { SpanLoader } from "./span-loader.ts";
import { telemetry, type TelemetryValue } from "./telemetry.ts";

const MARGIN_MS = 30_000;
const HOLD_MS = 500;
const SAME_MOMENT_MS = 1000;

interface Recorded {
  readonly loader: SpanLoader;
  samples: readonly Sample<TelemetryValue>[];
  time: number;
  hasAnswer: boolean;
  rightUntil: number;
  timer?: ReturnType<typeof setTimeout>;
}

const recorded = new Map<string, Recorded>();
type Listener = () => void;
// Several widgets can watch the same channel with different stale thresholds.
const listenersByChannel = new Map<string, Map<Listener, number>>();
const listeners = new Map<Listener, number>();

function watch(counts: Map<Listener, number>, listener: Listener) {
  counts.set(listener, (counts.get(listener) ?? 0) + 1);
  return () => {
    const count = counts.get(listener) ?? 0;
    if (count <= 1) counts.delete(listener);
    else counts.set(listener, count - 1);
  };
}

function notifyChannel(channel: string) {
  for (const listener of listenersByChannel.get(channel)?.keys() ?? []) listener();
}

timeline.subscribe(() => {
  if (timeline.isLive) {
    for (const { loader, timer } of recorded.values()) {
      loader.stop();
      clearTimeout(timer);
    }
    recorded.clear();
  }
  for (const listener of listeners.keys()) listener();
});

// On pause, hold the last live value for display until the recording arrives.
function lastLive(channel: string, at: number): readonly Sample<TelemetryValue>[] {
  const time = telemetry.time(channel);
  const value = telemetry.latest(channel);
  return time === undefined || value === undefined || Math.abs(time - at) > SAME_MOMENT_MS ? [] : [[Math.min(time, at), value]];
}

// Keep the last displayed time briefly while the next request runs.
function keep(entry: Recorded, time: number) {
  entry.time = time;
  entry.rightUntil = performance.now() + HOLD_MS;
}

function open(channel: string, at: number): Recorded {
  const load = async (span: Parameters<typeof fetchValues>[1], signal: AbortSignal): Promise<boolean> => {
    const loaded = await fetchValues(channel, span, signal).catch(() => null);
    if (signal.aborted) return false;
    if (!loaded) notifyFailure();
    // A failed request leaves no samples, so the channel is stale and never keeps an unconfirmed value.
    entry.samples = loaded ?? [];
    entry.hasAnswer = true;
    return loaded !== null;
  };
  const onLoaded = ({ end }: TimeSpan) => {
    clearTimeout(entry.timer);
    entry.timer = undefined;
    keep(entry, end);
    notifyChannel(channel);
  };
  const entry: Recorded = { loader: new SpanLoader(load, onLoaded), samples: lastLive(channel, at), time: at, hasAnswer: false, rightUntil: 0 };
  keep(entry, at);
  recorded.set(channel, entry);
  return entry;
}

const stepNow = () => (MARGIN_MS * timeline.speed * 2) / STEPS;

function entryAt(channel: string, at: number): Recorded {
  const entry = recorded.get(channel) ?? open(channel, at);
  const { loader } = entry;
  const margin = MARGIN_MS * timeline.speed;
  const point = { start: at, end: at, step: stepNow() };
  loader.need(point, margin);
  if (loader.covers(point)) keep(entry, at);
  else
    entry.timer ??= setTimeout(() => {
      entry.timer = undefined;
      notifyChannel(channel);
    }, HOLD_MS);
  return entry;
}

// A text channel can have 10,000 samples. Find the last reading at or before the playhead.
function sampleOf({ samples, time }: Recorded): Sample<TelemetryValue> | undefined {
  let low = 0;
  let high = samples.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (samples[middle][0] <= time) low = middle + 1;
    else high = middle;
  }
  return samples[low - 1];
}

function displayed(channel: string, at: number): Sample<TelemetryValue> | undefined {
  const entry = entryAt(channel, at);
  return performance.now() < entry.rightUntil ? sampleOf(entry) : undefined;
}

// The readings at the shown moment, for everything in a workspace. A command dialog reads telemetry, because a command acts now.
export const shown = {
  latest(channel: string): TelemetryValue | undefined {
    const { at } = timeline;
    if (at === null) return telemetry.latest(channel);
    return displayed(channel, at)?.[1];
  },
  time(channel: string): number | undefined {
    const { at } = timeline;
    return at === null ? telemetry.time(channel) : displayed(channel, at)?.[0];
  },
  isLoading(channel: string): boolean {
    const { at } = timeline;
    if (at === null) return telemetry.isLoading(channel);
    const entry = entryAt(channel, at);
    return !entry.hasAnswer && entry.samples.length === 0;
  },
  isStale(channel: string, staleMs = STALE_MS): boolean {
    const { at } = timeline;
    if (at === null) return telemetry.isStale(channel, staleMs);
    const entry = entryAt(channel, at);
    // Loading does not make a channel stale. The last known state stays until the recording of the new time arrives.
    if (!entry.hasAnswer) return telemetry.isStale(channel, staleMs);
    const sample = sampleOf(entry);
    if (sample === undefined || sample[1] === null) return true;
    // A fast replay loads samples further apart, and that distance is not a gap in the recording.
    return entry.time - sample[0] >= Math.max(staleMs, stepNow() * 2);
  },
  subscribe(channel: string, listener: () => void, staleMs = STALE_MS): () => void {
    const onLive = () => {
      if (timeline.isLive) listener();
    };
    const stopLive = telemetry.subscribe(channel, onLive, staleMs);
    const own = listenersByChannel.get(channel) ?? new Map<Listener, number>();
    listenersByChannel.set(channel, own);
    const stopReplay = watch(listeners, listener);
    const stopChannel = watch(own, listener);
    return () => {
      stopLive();
      stopReplay();
      stopChannel();
      if (own.size > 0) return;
      listenersByChannel.delete(channel);
      const entry = recorded.get(channel);
      entry?.loader.stop();
      clearTimeout(entry?.timer);
      recorded.delete(channel);
    };
  },
};
