import { LEVELS } from "../../lib/rules.ts";
import { isFiniteNumber, isRecord, isText, uniqueById } from "../../lib/values.ts";

export type Level = (typeof LEVELS)[number];

/** The system of everything that Praxis itself noticed. */
const PRAXIS = "Praxis";

/** Something that happened at one moment, or that lasts until its cause is gone. */
export interface LiveEvent {
  readonly id: string;
  /** What it is about, such as "Propulsion". Several devices can write to the same one. */
  readonly system: string;
  readonly level: Level;
  readonly text: string;
  /** Unix milliseconds, by the clock of the API. */
  readonly start: number;
  /** Null while it is active. The same as `start` for a single moment. */
  readonly end: number | null;
}

/** Whether `Date` can show it. It throws for anything larger. */
const isTime = (value: unknown): value is number => isFiniteNumber(value) && Math.abs(value) <= 8.64e15;

/** Reads one event as sent by the API. A level that this page does not know yet counts as critical, so that it is never hidden. */
function readEvent(raw: unknown): LiveEvent | null {
  if (!isRecord(raw)) return null;
  const { id, system, level, text, start, end } = raw;
  if (!isText(id) || !isText(system) || typeof text !== "string" || !isTime(start) || (end !== null && !isTime(end))) return null;
  return { id, system, level: LEVELS.find((other) => other === level) ?? "critical", text, start, end };
}

export const readEvents = (raw: unknown): LiveEvent[] => (Array.isArray(raw) ? uniqueById(raw.map(readEvent)) : []);

export const isActive = (event: LiveEvent) => event.end === null;

/** Praxis first, and then the others by name. A system stays when nothing is wrong, so that its tab does not move. */
export const systemsOf = (defined: readonly string[], events: readonly LiveEvent[]) => [
  ...new Set([PRAXIS, ...[...defined, ...events.map((event) => event.system)].sort()]),
];

/** How many alerts are active of each level that has any, the most important first. */
export const countActive = (events: readonly LiveEvent[]) =>
  LEVELS.filter((level) => level !== "info")
    .map((level) => ({ level, count: events.filter((event) => isActive(event) && event.level === level).length }))
    .filter(({ count }) => count > 0)
    .reverse();

/** What is active first, the most important on top. Then everything else, the newest on top. */
export const inOrder = (events: readonly LiveEvent[]) =>
  [...events].sort(
    (a, b) =>
      Number(isActive(b)) - Number(isActive(a)) ||
      (isActive(a) ? LEVELS.indexOf(b.level) - LEVELS.indexOf(a.level) : 0) ||
      b.start - a.start,
  );

/** Such as "12-26 17:01:53", in UTC like the clock in the header. */
export const formatEventTime = (time: number) => new Date(time).toISOString().slice(5, 19).replace("T", " ");

/** Such as "1.2 s" or "3 h 5 min". */
export function formatDuration(ms: number): string {
  if (ms < 59_950) return `${(Math.max(0, ms) / 1000).toFixed(1)} s`;
  const minutes = Math.round(ms / 60_000);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}
