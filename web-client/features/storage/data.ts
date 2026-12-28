import { formatBytes, formatCount, formatDay, formatList, isFiniteNumber, isRecord, isText } from "../../lib/values.ts";

/** How much space the recorded data takes, for each device and each program that wrote data without being a device. */

export interface Source {
  readonly device: string;
  readonly name: string;
  readonly isConnected: boolean;
  readonly isDeleting: boolean;
  readonly bytes: number;
  readonly samples: number;
  readonly events: number;
  readonly commands: number;
  /** The first and the last day with samples. Null without samples. */
  readonly days: readonly [string, string] | null;
}

export interface StoredData {
  /** The biggest first. Null until the API has measured them. */
  readonly sources: readonly Source[] | null;
  /** Whether the API still measures or deletes, so the sizes change. */
  readonly isBusy: boolean;
}

/** Reads the answer of the API. Null when anything about it is not as expected. */
export function readStoredData(raw: unknown): StoredData | null {
  if (!isRecord(raw) || typeof raw.is_busy !== "boolean") return null;
  if (raw.sources === null) return { sources: null, isBusy: raw.is_busy };
  if (!Array.isArray(raw.sources)) return null;
  const sources: Source[] = [];
  for (const item of raw.sources) {
    if (!isRecord(item)) return null;
    const { device, name, bytes, samples, events, commands, start, end } = item;
    if (typeof device !== "string" || typeof name !== "string") return null;
    if (!isFiniteNumber(bytes) || !isFiniteNumber(samples) || !isFiniteNumber(events) || !isFiniteNumber(commands)) return null;
    sources.push({
      ...{ device, name, bytes, samples, events, commands },
      isConnected: item.is_connected === true,
      isDeleting: item.is_deleting === true,
      // The last day ends when the next one starts.
      days: isText(start) && isText(end) ? [formatDay(start, "UTC"), formatDay(Date.parse(end) - 1, "UTC")] : null,
    });
  }
  return { sources, isBusy: raw.is_busy };
}

export const totalBytes = (sources: readonly Source[]) => sources.reduce((total, { bytes }) => total + bytes, 0);

/** What is lost without these sources, such as "1,204 samples and 3 events". */
export function describe(sources: readonly Source[]): string {
  const total = (field: "samples" | "events" | "commands") => sources.reduce((sum, source) => sum + source[field], 0);
  const counts = [formatCount(total("samples"), "sample"), formatCount(total("events"), "event"), formatCount(total("commands"), "command")];
  return formatList(counts.filter((count) => !count.startsWith("0 ")));
}

/** They stay apart for people who see fewer colors, in this order and on a dark background. */
const COLORS = ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"];
export const OTHER_COLOR = "#737373";

/** Gives the biggest sources a color. Each one keeps its color while the sizes change, and the others share a gray. */
export function withColors(colors: ReadonlyMap<string, string>, sources: readonly Source[]): ReadonlyMap<string, string> {
  const next = new Map(colors);
  for (const { device } of sources) {
    if (next.size < COLORS.length && !next.has(device)) next.set(device, COLORS[next.size]);
  }
  return next;
}

interface Segment {
  readonly color: string;
  readonly bytes: number;
  /** Shown under the pointer. */
  readonly label: string;
}

/** The parts of the bar. The sources without a color are one part at the end. */
export function segmentsOf(sources: readonly Source[], colors: ReadonlyMap<string, string>): Segment[] {
  const all = totalBytes(sources);
  const label = (name: string, bytes: number) => `${name}: ${formatBytes(bytes)} (${Math.round((bytes / all) * 100)}%)`;
  const segments = sources.flatMap(({ device, name, bytes }) => {
    const color = colors.get(device);
    return color && bytes > 0 ? [{ color, bytes, label: label(name, bytes) }] : [];
  });
  const others = sources.filter(({ device }) => !colors.has(device));
  const bytes = totalBytes(others);
  return bytes > 0 ? [...segments, { color: OTHER_COLOR, bytes, label: label(`${others.length} more`, bytes) }] : segments;
}
