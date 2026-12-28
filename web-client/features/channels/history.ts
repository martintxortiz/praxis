import { clamp, isFiniteNumber, isRecord } from "../../lib/values.ts";
import { telemetry, type TelemetryValue } from "./telemetry.ts";

const STEPS = 400;
const DELAY_MS = 200;
const CLOCK_SMOOTHING = 0.05;
const CLOCK_JUMP_MS = 1000;

const OLD_MS = 1000;

const TIMEOUT_MS = 30_000;

type Sample = readonly [time: number, value: number | null];

export class ChannelHistory {
  readonly range: number;
  readonly step: number;
  times: number[] = [];
  values: (number | null)[] = [];
  version = 0;
  private clockOffset: number | null = null;

  constructor(range: number) {
    this.range = range;
    this.step = range / STEPS;
  }

  now() {
    return Date.now() + (this.clockOffset ?? 0) - DELAY_MS;
  }

  get hasClock() {
    return this.clockOffset !== null;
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
    while (this.times.length > 0 && this.times[this.times.length - 1] >= time) this.remove(this.times.length - 1);
    this.times.push(time);
    this.values.push(value);
    this.thinOut();
  }

  interrupt() {
    if (typeof this.values.at(-1) !== "number") return;
    this.times.push(this.times[this.times.length - 1] + 1);
    this.values.push(null);
  }

  merge(recorded: readonly Sample[]) {
    const last = recorded.at(-1)?.[0] ?? -Infinity;
    const newer = this.times.flatMap((time, i): Sample[] => (time > last ? [[time, this.values[i]]] : []));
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

export const readSamples = (raw: unknown): Sample[] =>
  (Array.isArray(raw) ? raw : [])
    .flatMap((sample): Sample[] => {
      const time = isRecord(sample) && typeof sample.time === "string" ? Date.parse(sample.time) : NaN;
      return Number.isFinite(time) ? [[time, numberOf(sample.value)]] : [];
    })
    .reverse();

async function fetchSamples(channel: string, range: number): Promise<Sample[]> {
  const start = new Date(Date.now() - range).toISOString();
  const query = new URLSearchParams({ start, step: `${range / 1000 / STEPS}`, limit: "10000" });
  const response = await fetch(`/api/v1/channels/${encodeURIComponent(channel)}/history?${query}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`History request failed (${response.status})`);
  return readSamples(await response.json());
}

interface Shared {
  readonly history: ChannelHistory;
  readonly listeners: Set<() => void>;
  readonly stop: () => void;
}
const shared = new Map<string, Shared>();
const failureListeners = new Set<() => void>();
const keyOf = (channel: string, range: number) => `${channel} ${range}`;

function start(channel: string, range: number): Shared {
  const history = new ChannelHistory(range);
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const load = async () => {
    if (telemetry.state() !== "connected") return;
    const recorded = await fetchSamples(channel, range).catch(() => null);
    history.merge(recorded ?? []);
    notify();
    if (!recorded) for (const listener of failureListeners) listener();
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
    notify();
  }, Infinity);
  const stopState = telemetry.onStateChange(load);
  void load();
  const timer = setInterval(
    () => {
      history.forgetOld();
      notify();
    },
    clamp(range / 1000, 16, 1000),
  );
  const stop = () => {
    stopValues();
    stopState();
    clearInterval(timer);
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
  onFailure(listener: () => void): () => void {
    failureListeners.add(listener);
    return () => void failureListeners.delete(listener);
  },
};
