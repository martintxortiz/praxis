export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

export const isFiniteNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

export const isText = (value: unknown): value is string => typeof value === "string" && value.length > 0;

export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export function roundTo(value: number, decimals: number): number {
  const scale = 10 ** decimals;
  return Math.round(value * scale) / scale;
}

// Reads a typed number or a sum, such as 120+10 or 3*(40-5). Decimals start with a point or a comma.
export function parseNumber(text: string): number | null {
  let rest = text.replaceAll(",", ".").replace(/\s/g, "");
  const take = (pattern: RegExp) => {
    const found = pattern.exec(rest)?.[0];
    if (found) rest = rest.slice(found.length);
    return found;
  };
  const factor = (): number => {
    if (take(/^-/)) return -factor();
    if (take(/^\+/)) return factor();
    if (!take(/^\(/)) return Number(take(/^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i) ?? NaN);
    const inside = sum();
    return take(/^\)/) ? inside : NaN;
  };
  const chain = (next: () => number, sign: RegExp, combine: (a: number, sign: string, b: number) => number) => {
    let total = next();
    for (let found = take(sign); found; found = take(sign)) total = combine(total, found, next());
    return total;
  };
  const product = () => chain(factor, /^[*/]/, (a, sign, b) => (sign === "*" ? a * b : a / b));
  const sum = (): number => chain(product, /^[+-]/, (a, sign, b) => (sign === "+" ? a + b : a - b));
  const total = sum();
  return rest === "" && Number.isFinite(total) ? total : null;
}

const TIME_UNITS = [
  ["d", 86_400],
  ["h", 3600],
  ["m", 60],
  ["s", 1],
] as const;

// 5400 seconds are 1h 30m.
export function formatDuration(seconds: number): string {
  let rest = roundTo(seconds, 3);
  const parts = TIME_UNITS.flatMap(([unit, length]) => {
    const count = unit === "s" ? roundTo(rest, 3) : Math.floor(rest / length);
    rest -= count * length;
    return count > 0 ? [`${count}${unit}`] : [];
  });
  return parts.join(" ") || "0s";
}

const DURATION_AMOUNT = "(\\d+\\.?\\d*|\\.\\d+)";
const DURATION_PATTERN = new RegExp(`^(?:${DURATION_AMOUNT}d)?(?:${DURATION_AMOUNT}h)?(?:${DURATION_AMOUNT}m(?:in)?)?(?:${DURATION_AMOUNT}s)?$`);
const LIST_FORMAT = new Intl.ListFormat("en-GB");

// Reads a typed time, such as 45s, 1h 30m or 1.5h, in seconds. A number without a unit is in seconds.
export function parseDuration(text: string): number | null {
  const typed = text.toLowerCase().replaceAll(",", ".").replace(/\s/g, "");
  const counts = DURATION_PATTERN.exec(typed);
  if (!typed || !counts) return parseNumber(text);
  const total = TIME_UNITS.reduce((sum, [, length], index) => sum + Number(counts[index + 1] ?? 0) * length, 0);
  return Number.isFinite(total) ? total : null;
}

export const nextStep = (values: readonly number[], current: number, direction: 1 | -1) =>
  (direction > 0 ? values.find((other) => other > current) : values.findLast((other) => other < current)) ?? current;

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

export const formatList = (texts: readonly string[]) => LIST_FORMAT.format(texts);

export const formatDay = (time: string | number, timeZone?: string) =>
  new Date(time).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone });

export function formatBytes(bytes: number): string {
  const units = ["B", "KB", "MB", "GB"];
  const power = Math.min(units.length - 1, Math.floor(Math.log10(Math.max(1, bytes)) / 3));
  return `${(bytes / 1000 ** power).toFixed(power > 0 ? 1 : 0)} ${units[power]}`;
}

export function defineDragData<T>(mimeType: string, read: (raw: unknown) => T | null) {
  const isIn = (transfer: DataTransfer) => transfer.types.includes(mimeType);
  let dragged: T | null = null;
  const forget = () => (dragged = null);
  return {
    write(transfer: DataTransfer, data: T) {
      transfer.setData(mimeType, JSON.stringify(data));
      dragged = data;
      if (typeof window !== "undefined") window.addEventListener("dragend", forget, { once: true });
    },
    isIn,
    // Until the drop, the browser hides what is dragged. Only the window that started the drag knows it.
    peek: (transfer: DataTransfer) => (isIn(transfer) ? dragged : null),
    read(transfer: DataTransfer) {
      forget();
      return read(parseJson(transfer.getData(mimeType)));
    },
  };
}

export const lineHeightOf = ({ deltaMode }: WheelEvent) =>
  deltaMode === WheelEvent.DOM_DELTA_LINE ? 32 : deltaMode === WheelEvent.DOM_DELTA_PAGE ? 400 : 1;

// Browsers turn the wheel sideways while Shift is held.
export function wheelZoomFactor(wheel: WheelEvent, perPixel = 0.002): number {
  const delta = wheel.shiftKey && wheel.deltaY === 0 ? wheel.deltaX : wheel.deltaY;
  return Math.exp(clamp(delta * lineHeightOf(wheel), -300, 300) * perPixel);
}
