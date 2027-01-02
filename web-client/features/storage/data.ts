import { formatBytes, formatCount, formatDay, formatList, isFiniteNumber, isRecord, isText } from "../../lib/values.ts";

export interface Source {
  readonly device: string;
  readonly name: string;
  readonly isConnected: boolean;
  readonly isDeleting: boolean;
  readonly bytes: number;
  readonly samples: number;
  readonly events: number;
  readonly commands: number;
  readonly days: readonly [string, string] | null;
}

export interface StoredData {
  readonly sources: readonly Source[] | null;
  readonly isBusy: boolean;
}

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
      days: isText(start) && isText(end) ? [formatDay(start, "UTC"), formatDay(Date.parse(end) - 1, "UTC")] : null,
    });
  }
  return { sources, isBusy: raw.is_busy };
}

export const totalBytes = (sources: readonly Source[]) => sources.reduce((total, { bytes }) => total + bytes, 0);

export function describe(sources: readonly Source[]): string {
  const total = (field: "samples" | "events" | "commands") => sources.reduce((sum, source) => sum + source[field], 0);
  const counts = [formatCount(total("samples"), "sample"), formatCount(total("events"), "event"), formatCount(total("commands"), "command")];
  return formatList(counts.filter((count) => !count.startsWith("0 ")));
}

const COLORS = ["#338ced", "#e76624", "#00a888", "#c08000", "#e24d8b", "#0aac23", "#8f7ce8", "#eb6263"];
export const OTHER_COLOR = "#737373";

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
  readonly label: string;
}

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
