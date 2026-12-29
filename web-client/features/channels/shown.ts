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
const listenersByChannel = new Map<string, Set<() => void>>();

function notifyChannel(channel: string) {
  for (const listener of listenersByChannel.get(channel) ?? []) listener();
}

function notifyAll() {
  const unique = new Set<() => void>();
  for (const set of listenersByChannel.values()) {
    for (const listener of set) unique.add(listener);
  }
  for (const listener of unique) listener();
}

timeline.subscribe(() => {
  if (timeline.isLive) {
    for (const { loader, timer } of recorded.values()) {
      loader.stop();
      clearTimeout(timer);
    }
    recorded.clear();
  }
  notifyAll();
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
  const load = async (span: Parameters<typeof fetchValues>[1], signal: AbortSignal) => {
    const loaded = await fetchValues(channel, span, signal).catch(() => null);
    if (signal.aborted) return;
    if (!loaded) notifyFailure();
    // A failed request leaves no samples, so the channel is stale and never keeps an unconfirmed value.
    entry.samples = loaded ?? [];
    entry.hasAnswer = true;
  };
  const onLoaded = ({ end }: TimeSpan) => {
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
  loader.need({ start: at, end: at, step: stepNow() }, margin);
  if (loader.covers({ start: at, end: at })) keep(entry, at);
  else
    entry.timer ??= setTimeout(() => {
      entry.timer = undefined;
      notifyChannel(channel);
    }, HOLD_MS);
  return entry;
}

const sampleOf = ({ samples, time }: Recorded) => samples.findLast(([sampleTime]) => sampleTime <= time);
const displayedValue = (entry: Recorded) => (performance.now() < entry.rightUntil ? sampleOf(entry)?.[1] : undefined);

// What the page shows for a channel. It is the live value, or the recorded one while the timeline is in the past.
export const shown = {
  latest(channel: string): TelemetryValue | undefined {
    const { at } = timeline;
    if (at === null) return telemetry.latest(channel);
    return displayedValue(entryAt(channel, at));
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
  // Whether there is no value to show yet because it is still on its way.
  isLoading(channel: string): boolean {
    const { at } = timeline;
    if (at === null) return telemetry.isLoading(channel);
    const entry = entryAt(channel, at);
    return displayedValue(entry) === undefined && !entry.loader.covers({ start: at, end: at });
  },
  subscribe(channel: string, listener: () => void, staleMs = STALE_MS): () => void {
    const onLive = () => {
      if (timeline.isLive) listener();
    };
    const stopLive = telemetry.subscribe(channel, onLive, staleMs);
    const set = listenersByChannel.get(channel) ?? new Set();
    set.add(listener);
    listenersByChannel.set(channel, set);
    return () => {
      stopLive();
      if (set.delete(listener) && set.size === 0) listenersByChannel.delete(channel);
    };
  },
};
