import { clamp, isFiniteNumber, isRecord } from "../../lib/values.ts";
import { telemetry, type TelemetryValue } from "./telemetry.ts";

/**
 * A range is divided into this many steps, of which only the lowest and highest value matter.
 * That is about one per pixel, so a long range draws as fast as a short one and still shows every peak.
 */
const STEPS = 400;
/** Charts run this far behind, so that a sample has arrived before its place comes into view, also when it was delayed on the way. */
const DELAY_MS = 200;
/** How quickly the clock follows a change in delay. Slowly, or the chart would shake along with the network. */
const CLOCK_SMOOTHING = 0.05;
const CLOCK_JUMP_MS = 1000;

/** The API gives the age of a value from here on. Such a value was there before, so its time says nothing about the clock of the device. */
const OLD_MS = 1000;

/** Longer than the API lets a query run, including its wait for other queries. */
const TIMEOUT_MS = 30_000;

type Sample = readonly [time: number, value: number | null];

/** The last `range` milliseconds of a channel. Times are Unix milliseconds by the clock of the device, in ascending order. */
export class ChannelHistory {
  readonly range: number;
  /** At most three samples are kept in this many milliseconds. */
  readonly step: number;
  times: number[] = [];
  /** Null where there is no value, which interrupts the line. */
  values: (number | null)[] = [];
  /** Goes up when samples that may already be in view were replaced. */
  version = 0;
  /** How far the clock of the device is ahead of ours. Null before the first live value. */
  private clockOffset: number | null = null;

  constructor(range: number) {
    this.range = range;
    this.step = range / STEPS;
  }

  /** The time at the end of the chart, by the clock of the device. */
  now() {
    return Date.now() + (this.clockOffset ?? 0) - DELAY_MS;
  }

  /** Whether the clock of the device is known. Until then, `now` follows the clock of the browser. */
  get hasClock() {
    return this.clockOffset !== null;
  }

  /** Adds what happened between the newest value and the one before it. The clock only follows the newest. */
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
    // Later samples are from before the clock of the device was set back, or mark a gap that turned out not to be one.
    while (this.times.length > 0 && this.times[this.times.length - 1] >= time) this.remove(this.times.length - 1);
    this.times.push(time);
    this.values.push(value);
    this.thinOut();
  }

  /** Interrupts the line after the last value. */
  interrupt() {
    if (typeof this.values.at(-1) !== "number") return;
    this.times.push(this.times[this.times.length - 1] + 1);
    this.values.push(null);
  }

  /** Puts recorded samples in place of everything up to the last of them. */
  merge(recorded: readonly Sample[]) {
    const last = recorded.at(-1)?.[0] ?? -Infinity;
    const newer = this.times.flatMap((time, i): Sample[] => (time > last ? [[time, this.values[i]]] : []));
    const samples = [...recorded, ...newer];
    this.times = samples.map(([time]) => time);
    this.values = samples.map(([, value]) => value);
    this.version++;
  }

  /** Forgets what is too old, except for one sample, so that the line reaches the start. */
  forgetOld() {
    const start = this.now() - this.range;
    let old = 0;
    while (this.times[old + 1] < start) old++;
    if (old === 0) return;
    this.times.splice(0, old);
    this.values.splice(0, old);
  }

  /** With four samples in the newest step, drops the one that is not the lowest, highest or newest. */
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

/** Reads samples as sent by the API, newest first. */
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
    // Without recorded samples the chart still fills up with live ones.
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
  }, Infinity); // Never told about staleness, which only depends on who shows the samples.
  // Also after a lost connection, to fill in what was missed.
  const stopState = telemetry.onStateChange(load);
  void load();
  // About as often as the chart moves by a pixel, at most once per frame.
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

/** Recent values of channels: what was recorded, continued with the live values. Kept only while someone listens. */
export const channelHistory = {
  get: (channel: string, range: number): ChannelHistory | undefined => shared.get(keyOf(channel, range))?.history,
  /** Calls `listener` for every new value, and regularly to move the time along. Returns the function that stops it. */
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
  /** Calls `listener` when recorded values could not be loaded. Returns the function that stops it. */
  onFailure(listener: () => void): () => void {
    failureListeners.add(listener);
    return () => void failureListeners.delete(listener);
  },
};
