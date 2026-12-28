/** Small helpers for checking and shaping plain values. Everything that enters the app from outside goes through these. */

export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

export const isFiniteNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

export const isText = (value: unknown): value is string => typeof value === "string" && value.length > 0;

export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export function roundTo(value: number, decimals: number): number {
  const scale = 10 ** decimals;
  return Math.round(value * scale) / scale;
}

/** `crypto.randomUUID` does not exist on pages without HTTPS, such as Praxis at the address of a computer in the local network. */
export const randomId = () => Array.from(crypto.getRandomValues(new Uint32Array(4)), (part) => part.toString(16).padStart(8, "0")).join("");

/** Copy of `source` with `item` added, or removed if it was already there. */
export function toggled<T>(source: ReadonlySet<T>, item: T): Set<T> {
  const next = new Set(source);
  if (!next.delete(item)) next.add(item);
  return next;
}

/** The item with the lowest `costOf`, if any is within `limit`. The first one wins a tie. */
export function lowestBy<T>(items: Iterable<T>, costOf: (item: T) => number, limit = Infinity): T | undefined {
  let best: T | undefined;
  let bestCost = Infinity;
  for (const item of items) {
    const cost = costOf(item);
    if (cost <= limit + 1e-9 && cost < bestCost) [best, bestCost] = [item, cost];
  }
  return best;
}

/** Leaves out what could not be read (null), and repeats of an id. */
export function uniqueById<T extends { readonly id: string }>(items: readonly (T | null)[]): T[] {
  const byId = new Map<string, T>();
  for (const item of items) if (item && !byId.has(item.id)) byId.set(item.id, item);
  return [...byId.values()];
}

/** `JSON.parse` that returns undefined instead of throwing. */
export function parseJson(text: string | null | undefined): unknown {
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Such as "1,204 samples". */
export const formatCount = (count: number, word: string) => `${count.toLocaleString("en-US")} ${word}${count === 1 ? "" : "s"}`;

/** Such as "2 folders, 14 channels and 1 device". */
export const formatList = (texts: readonly string[]) => new Intl.ListFormat("en-GB").format(texts);

/** Such as "28 Dec 2026", in the time zone of the browser unless there is another one. */
export const formatDay = (time: string | number, timeZone?: string) =>
  new Date(time).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone });

/** Such as "12.3 MB". */
export function formatBytes(bytes: number): string {
  const units = ["B", "KB", "MB", "GB"];
  const power = Math.min(units.length - 1, Math.floor(Math.log10(Math.max(1, bytes)) / 3));
  return `${(bytes / 1000 ** power).toFixed(power > 0 ? 1 : 0)} ${units[power]}`;
}
