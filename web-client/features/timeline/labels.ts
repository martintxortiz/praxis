import type { TimeSpan } from "../channels/history.ts";
import { DAY, HOUR, MINUTE, UTC, type Clock } from "./timeline.ts";

const MISSION_PATTERN = /^(?:T?([+-]))?(\d+):(\d{2})(?::(\d{2}(?:\.\d{1,3})?))?$/;
const MOMENT_PATTERN =
  /^(?:(?:(\d{4})-(\d{2})-(\d{2})|(\d{1,2})\/(\d{1,2})\/(?:20)?(\d{2}))[T ]+)?(\d{1,2}):(\d{2})(?::(\d{2}(?:\.\d{1,3})?))?(Z?)$/;

const two = (value: number) => String(value).padStart(2, "0");

// Calendar days use UTC midnight for arithmetic. Only the chosen date and time use the workspace clock.
export function monthStart(day: number, offset = 0) {
  const date = new Date(day);
  return date.setUTCMonth(date.getUTCMonth() + offset, 1);
}

export function shiftMonth(day: number, offset: number) {
  const target = monthStart(day, offset) + (day - monthStart(day));
  return Math.min(target, monthStart(day, offset + 1) - DAY);
}

// Use the offset at the sample, since a replay can cross a daylight saving change.
export function clockOrigin(clock: Clock, time: number): number {
  if (clock.mode === "mission") return clock.zero;
  return clock.mode === "local" ? new Date(time).getTimezoneOffset() * MINUTE : 0;
}

export function clockTime(time: number, clock: Clock, length: number): string {
  const value = Math.trunc(time) - clockOrigin(clock, time);
  if (clock.mode !== "mission") return new Date(value).toISOString().slice(11, 11 + length);

  // Mission hours continue past midnight and can exceed two digits.
  const elapsed = Math.abs(value);
  const minutes = new Date(elapsed % HOUR).toISOString().slice(13, 11 + length);
  return `T${value < 0 ? "-" : "+"}${two(Math.floor(elapsed / HOUR))}${minutes}`;
}

export function clockParts(time: number | null, msPerPixel: number, clock: Clock) {
  // A mission clock keeps its seconds, because T+00:12 may be hours or minutes.
  const isCoarse = msPerPixel >= 1000 && clock.mode !== "mission";
  const length = isCoarse ? 5 : msPerPixel >= 500 ? 8 : msPerPixel >= 50 ? 10 : 12;
  const value = time === null ? "--:--:--".slice(0, length) : clockTime(time, clock, length);
  if (clock.mode === "mission") return { date: "", value, zone: time === null ? "MET" : "" };
  const offset = -clockOrigin(clock, time ?? Date.now());
  const date = time === null ? "" : new Date(time + offset).toISOString().slice(0, 10);
  const minutes = Math.abs(offset) / MINUTE;
  // UTC is the clock of the app, so only another one is named.
  const zone = clock.mode === "utc" ? "" : `UTC${offset < 0 ? "-" : "+"}${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`;
  return { date, value, zone };
}

export function editableMoment(time: number, clock: Clock): string {
  const { date, value } = clockParts(time, 500, clock);
  return date ? `${date} ${value}` : value;
}

export function momentLabel(time: number, msPerPixel: number, clock: Clock = UTC): string {
  const { date, value, zone } = clockParts(time, msPerPixel, clock);
  return [date, value, zone].filter(Boolean).join(" ");
}

// Reads a typed time the way the clock shows it, such as 2026-12-29 16:31 or T+00:05:00. A time without a date is on the day of `near`.
export function parseMoment(text: string, clock: Clock, near: number): number | null {
  const typed = text.trim().toUpperCase();
  if (clock.mode === "mission") {
    const parts = MISSION_PATTERN.exec(typed);
    if (parts) {
      const [, sign, hours, minutes, seconds = "0"] = parts;
      if (Number(minutes) >= 60 || Number(seconds) >= 60) return null;
      const elapsed = Number(hours) * HOUR + Number(minutes) * MINUTE + Math.round(Number(seconds) * 1000);
      const moment = clock.zero + (sign === "-" ? -elapsed : elapsed);
      return Number.isFinite(new Date(moment).getTime()) ? moment : null;
    }
  }
  const parts = MOMENT_PATTERN.exec(typed);
  if (!parts) return null;
  const [, year, isoMonth, isoDay, month, day, shortYear, hours, minutes, seconds = "00", utc] = parts;
  if (Number(hours) >= 24) return null;
  const dayClock: Clock = clock.mode === "local" && !utc ? clock : UTC;
  const [nearYear, nearMonth, nearDay] = clockParts(near, 1, dayClock).date.split("-");
  const date = [year ?? (shortYear ? `20${shortYear}` : nearYear), two(Number(isoMonth ?? month ?? nearMonth)), two(Number(isoDay ?? day ?? nearDay))].join("-");
  const stamp = `${date}T${two(Number(hours))}:${minutes}:${seconds}`;
  const moment = Date.parse(stamp + (dayClock.mode === "local" ? "" : "Z"));
  // Date.parse normalizes some invalid days and times skipped by daylight saving.
  if (!Number.isFinite(moment)) return null;
  const parsed = clockParts(moment, 1, dayClock);
  return parsed.date === date && parsed.value.startsWith(stamp.slice(11)) ? moment : null;
}

function lengthLabel(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < MINUTE) return `${(ms / 1000).toFixed(1)} s`;
  const parts = (unit: number, label: string, smaller: number, suffix: string) => {
    const count = `${Math.floor(ms / unit)} ${label}`;
    const rest = Math.floor((ms % unit) / smaller);
    return rest ? `${count} ${rest} ${suffix}` : count;
  };
  if (ms < HOUR) return parts(MINUTE, "min", 1000, "s");
  if (ms < DAY) return parts(HOUR, "h", MINUTE, "min");
  return parts(DAY, "d", HOUR, "h");
}

export function previewLabel(behind: number, span: TimeSpan | null): string {
  return span ? `${lengthLabel(span.end - span.start)} range` : `${lengthLabel(behind < HOUR ? Math.max(0, behind) : Math.round(behind / MINUTE) * MINUTE)} behind`;
}

export function behindLabel(ms: number): string {
  if (ms < MINUTE) return "<1 min behind";
  return `${lengthLabel(Math.round(ms / MINUTE) * MINUTE)} behind`;
}
