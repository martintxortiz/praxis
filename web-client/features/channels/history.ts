import { clamp, isFiniteNumber, isRecord } from "../../lib/values.ts";
import { isValue } from "./live.ts";
import type { Needed } from "./span-loader.ts";
import { telemetry, type TelemetryValue } from "./telemetry.ts";
import { channelTypes } from "./units.ts";

export const STEPS = 400;
const MIN_STEP_MS = 1;
export const DELAY_MS = 200;
const CLOCK_SMOOTHING = 0.05;
export const CLOCK_JUMP_MS = 1000;

const OLD_MS = 1000;

const TIMEOUT_MS = 30_000;

export type Sample<T extends TelemetryValue = number | null> = readonly [time: number, value: T];

export interface TimeSpan {
  readonly start: number;
  readonly end: number;
}

export class ChannelHistory {
  range: number;
  times: number[] = [];
  values: (number | null)[] = [];
  // It is zero until the recorded samples are loaded.
  version = 0;
  private clockOffset: number | null = null;
  private stoppedAt: number | null = null;

  constructor(range: number) {
    this.range = range;
  }

  get step() {
    return this.range / STEPS;
  }

  now(time = Date.now()) {
    return this.stoppedAt ?? time + (this.clockOffset ?? 0) - DELAY_MS;
  }

  get hasClock() {
    return this.stoppedAt !== null || this.clockOffset !== null;
  }

  stoppedCopy(span: TimeSpan): ChannelHistory {
    const copy = new ChannelHistory(this.range);
    copy.times = [...this.times];
    copy.values = [...this.values];
    copy.stopAt(span);
    return copy;
  }

  stopAt({ start, end }: TimeSpan) {
    this.range = end - start;
    this.stoppedAt = end;
  }

  hasSamplesIn({ start, end }: TimeSpan) {
    return this.times.length > 0 && this.times[0] <= end && this.times[this.times.length - 1] >= start;
  }

  // Thinning out keeps the peaks, so these are exact.
  extremes({ start, end }: TimeSpan = { start: this.now() - this.range, end: this.now() }): readonly [lowest: number, highest: number] | null {
    let lowest = Infinity;
    let highest = -Infinity;
    for (let i = 0; i < this.values.length; i++) {
      const value = this.values[i];
      if (value === null || this.times[i] < start || this.times[i] > end) continue;
      if (value < lowest) lowest = value;
      if (value > highest) highest = value;
    }
    return lowest <= highest ? [lowest, highest] : null;
  }

  addPeaks(peaks: readonly Sample[]) {
    for (const [time, value] of peaks) if (value !== null) this.append(time, value);
  }

  add(time: number, value: number) {
    this.append(time, value);
    const offset = time - Date.now();
    const change = offset - (this.clockOffset ?? Infinity);
    this.clockOffset = Math.abs(change) > CLOCK_JUMP_MS ? offset : offset - change * (1 - CLOCK_SMOOTHING);
  }

  private append(time: number, value: number) {
    while (this.times.length > 0 && this.times[this.times.length - 1] >= time) {
      this.times.pop();
      this.values.pop();
    }
    this.times.push(time);
    this.values.push(value);
    this.thinOut();
    this.version++;
  }

  interrupt() {
    if (typeof this.values.at(-1) !== "number") return;
    this.times.push(this.times[this.times.length - 1] + 1);
    this.values.push(null);
    this.version++;
  }

  merge(recorded: readonly Sample[], end = Infinity) {
    const last = recorded.at(-1)?.[0] ?? -Infinity;
    const newer = this.times.flatMap((time, i): Sample[] => (time > last && time <= end ? [[time, this.values[i]]] : []));
    const samples = [...recorded, ...newer];
    this.times = samples.map(([time]) => time);
    this.values = samples.map(([, value]) => value);
    this.version++;
  }

  forgetOld() {
    const start = this.now() - this.range;
    let old = 0;
    while (this.times[old + 1] < start) old++;
    if (old === 0) return;
    this.times.splice(0, old);
    this.values.splice(0, old);
  }

  private thinOut() {
    const first = this.times.length - 4;
    const stepOf = (index: number) => Math.floor(this.times[index] / this.step);
    if (first < 0 || stepOf(first) !== stepOf(first + 3)) return;
    const older = [first, first + 1, first + 2].filter((index) => this.values[index] !== null);
    if (older.length < 3) return;
    const [, middle] = older.sort((a, b) => this.values[a]! - this.values[b]!);
    this.remove(middle);
  }

  private remove(index: number) {
    this.times.splice(index, 1);
    this.values.splice(index, 1);
  }
}

const numberOf = (value: TelemetryValue | undefined) => (typeof value === "boolean" ? Number(value) : isFiniteNumber(value) ? value : null);

const readRecorded = <T extends TelemetryValue>(raw: unknown, read: (value: TelemetryValue) => T): Sample<T>[] =>
  (Array.isArray(raw) ? raw : [])
    .flatMap((sample): Sample<T>[] => {
      const time = isRecord(sample) && typeof sample.time === "string" ? Date.parse(sample.time) : NaN;
      return Number.isFinite(time) ? [[time, read(isValue(sample.value) ? sample.value : null)]] : [];
    })
    .reverse();

export const readSamples = (raw: unknown): Sample[] => readRecorded(raw, numberOf);

interface HistoryQuery {
  readonly start?: number;
  readonly end?: number;
  readonly step?: number;
  readonly limit?: number;
  readonly before?: boolean;
}

async function fetchHistory(channel: string, { start, end, step, limit = 10_000, before }: HistoryQuery, signal: AbortSignal): Promise<unknown> {
  const query = new URLSearchParams({ limit: `${limit}` });
  if (start !== undefined) query.set("start", new Date(start).toISOString());
  if (end !== undefined) query.set("end", new Date(end).toISOString());
  if (step !== undefined) query.set("step", `${Math.max(MIN_STEP_MS, step) / 1000}`);
  if (before) query.set("before", "true");
  const response = await fetch(`/api/v1/channels/${encodeURIComponent(channel)}/history?${query}`, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
  });
  if (response.status === 401 && typeof location !== "undefined" && location.pathname !== "/login") {
    location.replace("/login");
  }
  if (!response.ok) throw new Error(`History request failed (${response.status})`);
  return response.json();
}

// The values as they were recorded, oldest first, with the last one before the start. Texts have no steps, so only the newest 10000 of them come.
export async function fetchValues(channel: string, { start, end, step }: Required<Omit<HistoryQuery, "limit" | "before">>, signal: AbortSignal) {
  const type = channelTypes.get(channel);
  const read = (value: TelemetryValue) => (type === "bool" && typeof value === "number" ? value !== 0 : value);
  const raw = await fetchHistory(channel, type === "str" ? { start, end, before: true } : { start, end, step, before: true }, signal);
  return readRecorded(raw, read);
}

interface Shared {
  readonly history: ChannelHistory;
  readonly listeners: Set<() => void>;
  readonly stop: () => void;
}
const shared = new Map<string, Shared>();
const failureListeners = new Set<() => void>();
export const notifyFailure = () => {
  for (const listener of failureListeners) listener();
};
const keyOf = (channel: string, range: number) => `${channel} ${range}`;

const isPageHidden = () => typeof document !== "undefined" && document.hidden;

function start(channel: string, range: number): Shared {
  const history = new ChannelHistory(range);
  const listeners = new Set<() => void>();
  let notifiedAt = 0;
  let loadController: AbortController | null = null;
  const notify = () => {
    notifiedAt = performance.now();
    for (const listener of listeners) listener();
  };
  const load = async () => {
    if (telemetry.state() !== "connected") return;
    loadController?.abort();
    const controller = (loadController = new AbortController());
    const recorded = await fetchHistory(channel, { start: Date.now() - range, step: history.step }, controller.signal).then(readSamples, () => null);
    if (controller.signal.aborted) return;
    history.merge(recorded ?? []);
    if (!isPageHidden()) notify();
    if (!recorded) notifyFailure();
  };
  const stopValues = telemetry.subscribe(channel, () => {
    const value = numberOf(telemetry.latest(channel));
    history.addPeaks(telemetry.peaks(channel).map(([time, peak]) => [time, numberOf(peak)]));
    if (value === null) history.interrupt();
    else {
      const time = telemetry.time(channel) ?? Date.now();
      if (telemetry.isStale(channel, OLD_MS)) history.addPeaks([[time, value]]);
      else history.add(time, value);
    }
    if (!isPageHidden()) notify();
  }, Infinity);
  const stopState = telemetry.onStateChange(load);
  void load();
  // Charts of the same range move at the same moment, so many of them need one redraw. A chart that just got a value was drawn already.
  const every = clamp(range / 1000, 16, 1000);
  let timer: ReturnType<typeof setTimeout>;
  const schedule = () => {
    const delay = every - (performance.now() % every);
    timer = setTimeout(move, delay < 1 ? delay + every : delay);
  };
  const move = () => {
    schedule();
    history.forgetOld();
    if (isPageHidden()) return;
    if (performance.now() - notifiedAt >= every - 1) notify();
  };
  schedule();
  const stop = () => {
    loadController?.abort();
    loadController = null;
    stopValues();
    stopState();
    clearTimeout(timer);
  };
  return { history, listeners, stop };
}

export const channelHistory = {
  get: (channel: string, range: number): ChannelHistory | undefined => shared.get(keyOf(channel, range))?.history,
  subscribe(channel: string, range: number, listener: () => void): () => void {
    const key = keyOf(channel, range);
    const entry = shared.get(key) ?? start(channel, range);
    shared.set(key, entry);
    entry.listeners.add(listener);
    return () => {
      if (!entry.listeners.delete(listener) || entry.listeners.size > 0) return;
      entry.stop();
      shared.delete(key);
    };
  },
  async loadInto(history: ChannelHistory, channel: string, { start, end, step }: Needed, signal: AbortSignal): Promise<boolean> {
    const recorded = await fetchHistory(channel, { start, end, step }, signal).then(readSamples, () => null);
    if (signal.aborted) return false;
    if (recorded) {
      history.merge(recorded, end);
      return true;
    }
    history.version++;
    notifyFailure();
    return false;
  },
  onFailure(listener: () => void): () => void {
    failureListeners.add(listener);
    return () => void failureListeners.delete(listener);
  },
};
