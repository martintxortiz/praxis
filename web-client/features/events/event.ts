import { LEVELS } from "../../lib/rules.ts";
import { formatDay, isFiniteNumber, isRecord, isText, uniqueById } from "../../lib/values.ts";
import type { Clock } from "../timeline/clock.ts";
import { clockParts } from "../timeline/labels.ts";

export type Level = (typeof LEVELS)[number];

const PRAXIS = "Praxis";

export interface LiveEvent {
  readonly id: string;
  readonly system: string;
  readonly level: Level;
  readonly text: string;
  readonly device: string;
  readonly start: number;
  readonly end: number | null;
}

const isTime = (value: unknown): value is number => isFiniteNumber(value) && Math.abs(value) <= 8.64e15;

function readEvent(raw: unknown): LiveEvent | null {
  if (!isRecord(raw)) return null;
  const { id, system, level, text, device, start, end } = raw;
  if (!isText(id) || !isText(system) || typeof text !== "string" || !isTime(start) || (end !== null && !isTime(end))) return null;
  return {
    id,
    system,
    level: LEVELS.find((other) => other === level) ?? "critical",
    text,
    device: isText(device) ? device : "",
    start,
    end,
  };
}

export const readEvents = (raw: unknown): LiveEvent[] => (Array.isArray(raw) ? uniqueById(raw.map(readEvent)) : []);

export const isActive = (event: LiveEvent) => event.end === null;

export const systemsOf = (defined: readonly string[], events: readonly LiveEvent[]) => [
  ...new Set([PRAXIS, ...[...defined, ...events.map((event) => event.system)].sort()]),
];

export const countActive = (events: readonly LiveEvent[]) =>
  LEVELS.filter((level) => level !== "info")
    .map((level) => ({ level, count: events.filter((event) => isActive(event) && event.level === level).length }))
    .filter(({ count }) => count > 0)
    .reverse();

export const inOrder = <T extends LiveEvent>(events: readonly T[]): T[] =>
  [...events].sort(
    (a, b) => Number(isActive(b)) - Number(isActive(a)) || (isActive(a) ? LEVELS.indexOf(b.level) - LEVELS.indexOf(a.level) : 0) || b.start - a.start,
  );

type RepeatedEvent = LiveEvent & { readonly firstStart: number };

export const grouped = (events: readonly LiveEvent[]): RepeatedEvent[] =>
  [...Map.groupBy(events, ({ device, level, text }) => JSON.stringify([device, level, text])).values()].map((same) => ({
    ...inOrder(same)[0],
    firstStart: Math.min(...same.map(({ start }) => start)),
  }));

export function formatEventTime(moment: number, clock: Clock) {
  const { date, value } = clockParts(moment, 500, clock);
  return { time: value, date: date && formatDay(date, "UTC") };
}

export function formatAgo(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  return minutes < 48 * 60 ? `${Math.floor(minutes / 60)} h ago` : `${Math.floor(minutes / (24 * 60))} days ago`;
}
