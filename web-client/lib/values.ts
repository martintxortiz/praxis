export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

export const isFiniteNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

export const isText = (value: unknown): value is string => typeof value === "string" && value.length > 0;

export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export function roundTo(value: number, decimals: number): number {
  const scale = 10 ** decimals;
  return Math.round(value * scale) / scale;
}

export const randomId = () => Array.from(crypto.getRandomValues(new Uint32Array(4)), (part) => part.toString(16).padStart(8, "0")).join("");

export function toggled<T>(source: ReadonlySet<T>, item: T): Set<T> {
  const next = new Set(source);
  if (!next.delete(item)) next.add(item);
  return next;
}

export function lowestBy<T>(items: Iterable<T>, costOf: (item: T) => number, limit = Infinity): T | undefined {
  let best: T | undefined;
  let bestCost = Infinity;
  for (const item of items) {
    const cost = costOf(item);
    if (cost <= limit + 1e-9 && cost < bestCost) [best, bestCost] = [item, cost];
  }
  return best;
}

export function uniqueById<T extends { readonly id: string }>(items: readonly (T | null)[]): T[] {
  const byId = new Map<string, T>();
  for (const item of items) if (item && !byId.has(item.id)) byId.set(item.id, item);
  return [...byId.values()];
}

export function parseJson(text: string | null | undefined): unknown {
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export const formatCount = (count: number, word: string) => `${count.toLocaleString("en-US")} ${word}${count === 1 ? "" : "s"}`;

export const formatList = (texts: readonly string[]) => new Intl.ListFormat("en-GB").format(texts);

export const formatDay = (time: string | number, timeZone?: string) =>
  new Date(time).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone });

export function formatBytes(bytes: number): string {
  const units = ["B", "KB", "MB", "GB"];
  const power = Math.min(units.length - 1, Math.floor(Math.log10(Math.max(1, bytes)) / 3));
  return `${(bytes / 1000 ** power).toFixed(power > 0 ? 1 : 0)} ${units[power]}`;
}
