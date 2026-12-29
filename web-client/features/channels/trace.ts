import { isFiniteNumber, isRecord } from "../../lib/values.ts";

const WINDOW_MS = 1000;

const PARTS = ["inDevice", "toApi", "inApi", "toViewer"] as const;

// Where the time of a reading went, in milliseconds, and how far the clock of its device is ahead. A time is null while nothing can tell it.
type Times = Readonly<Record<(typeof PARTS)[number] | "clock", number | null>>;
export type Trace = Times & { readonly device: string; readonly samples: number };
type TraceSummary = Times & { readonly total: number | null; readonly rate: number | null };

export function readTrace(raw: unknown): Trace | undefined {
  if (!isRecord(raw) || !isFiniteNumber(raw.samples)) return undefined;
  const timeOf = (value: unknown) => (isFiniteNumber(value) ? value : null);
  return {
    device: isFiniteNumber(raw.device) ? `${raw.device}` : "",
    samples: raw.samples,
    inDevice: timeOf(raw.inDevice),
    toApi: timeOf(raw.toApi),
    inApi: timeOf(raw.inApi),
    toViewer: timeOf(raw.toViewer),
    clock: timeOf(raw.clock),
  };
}

function average(values: readonly (number | null)[]): number | null {
  const known = values.filter((value) => value !== null);
  return known.length > 0 ? known.reduce((sum, value) => sum + value, 0) / known.length : null;
}

// The average of the last second, because single readings change too fast to read. A slow channel keeps its last two readings.
export class TraceWindow {
  private readings: { readonly at: number; readonly time: number; readonly trace: Trace }[] = [];

  add(time: number, trace: Trace, at = performance.now()) {
    const last = this.readings.at(-1)?.trace.samples ?? -1;
    if (trace.samples === last) return;
    // The API counts from zero again after a restart.
    if (trace.samples < last) this.readings = [];
    this.readings.push({ at, time, trace });
    while (this.readings.length > 2 && this.readings[0].at < at - WINDOW_MS) this.readings.shift();
  }

  read(): TraceSummary {
    const averageOf = (key: keyof Times) => average(this.readings.map(({ trace }) => trace[key]));
    const times: Times = {
      inDevice: averageOf("inDevice"),
      toApi: averageOf("toApi"),
      inApi: averageOf("inApi"),
      toViewer: averageOf("toViewer"),
      clock: averageOf("clock"),
    };
    const total = PARTS.reduce<number | null>((sum, part) => (sum === null || times[part] === null ? null : sum + times[part]), 0);
    const first = this.readings.at(0);
    const last = this.readings.at(-1);
    const seconds = first && last ? (last.time - first.time) / 1000 : 0;
    const rate = first && last && seconds > 0 ? (last.trace.samples - first.trace.samples) / seconds : null;
    return { ...times, total, rate };
  }
}
