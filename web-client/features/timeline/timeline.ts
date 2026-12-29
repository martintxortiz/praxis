import { readStored, writeStored } from "../../lib/storage.ts";
import { clamp, isFiniteNumber } from "../../lib/values.ts";
import { DELAY_MS, type TimeSpan } from "../channels/history.ts";

export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
const MIN_WINDOW_MS = 10 * SECOND;
const MAX_WINDOW_MS = 365 * DAY;
const RANGE_KEY = "praxis:timeline-range";
const CLOCK_KEY = "praxis:timeline-clock";
// How much time the timeline covers.
export const RANGES = [10 * MINUTE, HOUR, 6 * HOUR, DAY, 7 * DAY, 30 * DAY] as const;
const isLength = (ms: number) => ms >= MIN_WINDOW_MS && ms <= MAX_WINDOW_MS;
const storedRange = () => {
  const stored = readStored(RANGE_KEY);
  return isFiniteNumber(stored) && isLength(stored) ? stored : DAY;
};

export const SPEEDS = [0.1, 0.5, 1, 2, 5, 10] as const;

export type Clock = { readonly mode: "utc" | "local"; readonly zero: number | null } | { readonly mode: "mission"; readonly zero: number };
export const UTC: Clock = { mode: "utc", zero: null };

// The one time that everything on a page shows. It is live, or a moment in the past that can be replayed.
export class Timeline {
  private moment: number | null = null;
  private playing = false;
  private windowSpan = storedRange();
  private windowEnd: number | null = null;
  private isInView = true;
  private bars = 0;
  private chosenSpeed = 1;
  private chosenClock: Clock = readStored(CLOCK_KEY) === "local" ? { mode: "local", zero: null } : UTC;
  private readonly listeners = new Set<() => void>();

  // Like the live charts, which wait a moment for the newest samples.
  now() {
    return Date.now() - DELAY_MS;
  }

  // Without a timeline on the screen nobody could see that a page shows the past, so then it is always live.
  get at(): number | null {
    return this.bars > 0 ? this.moment : null;
  }

  get isLive() {
    return this.at === null;
  }

  get isPlaying() {
    return !this.isLive && this.playing;
  }

  get speed() {
    return this.chosenSpeed;
  }

  get clock(): Clock {
    return this.bars > 0 ? this.chosenClock : UTC;
  }

  // Only labels change. The playhead and recorded samples use absolute timestamps.
  setClock(mode: Clock["mode"], zero = this.chosenClock.zero) {
    if (mode === "mission") {
      if (zero === null || !Number.isFinite(zero)) return;
      this.chosenClock = { mode, zero: Math.trunc(zero) };
    } else {
      this.chosenClock = { mode, zero: this.chosenClock.zero };
      writeStored(CLOCK_KEY, mode);
    }
    this.notify();
  }

  get window(): TimeSpan {
    const now = this.now();
    const end = Math.min(this.windowEnd ?? now, now);
    return { start: end - this.windowSpan, end };
  }

  get followsNow() {
    return this.windowEnd === null;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  private notify() {
    for (const listener of this.listeners) listener();
  }

  show(): () => void {
    this.bars++;
    this.notify();
    return () => {
      this.bars--;
      this.notify();
    };
  }

  goLive() {
    this.moment = this.windowEnd = null;
    this.playing = false;
    this.notify();
  }

  goTo(time: number) {
    // Chart drags must not queue a jump into the past while the timeline is hidden.
    if (this.bars === 0) return;
    if (time >= this.now()) return this.goLive();
    this.moment = time;
    this.reveal(time);
    this.notify();
  }

  setRange(length: number) {
    const ms = clamp(length, MIN_WINDOW_MS, MAX_WINDOW_MS);
    writeStored(RANGE_KEY, ms);
    this.windowSpan = ms;
    const { moment } = this;
    // The window ends at now when it can. Otherwise the shown time is in the middle.
    this.moveWindow(moment === null || moment >= this.now() - ms ? Infinity : moment + ms / 2);
    this.notify();
  }

  // Moves one end of the window, and never the time shown. When the other end is in the way, the window moves and keeps its length.
  setStart(time: number) {
    const { start, end } = this.window;
    if (!isLength(end - time)) this.cover(time, time + end - start);
    else this.cover(time, this.followsNow ? Infinity : end);
  }

  // Infinity means now, as in zoomTo.
  setEnd(time: number) {
    const { start, end } = this.window;
    const until = Math.min(time, this.now());
    this.cover(isLength(until - start) ? start : until - (end - start), time);
  }

  private cover(start: number, end: number) {
    this.windowSpan = clamp(Math.min(end, this.now()) - start, MIN_WINDOW_MS, MAX_WINDOW_MS);
    this.moveWindow(end);
    this.notify();
  }

  // The time shown stays when it is inside, and a live page stays live when the part ends at now. Otherwise the start is shown.
  // Infinity means now, because now moves on between two calls.
  zoomTo(from: number, to: number) {
    const now = this.now();
    const end = Math.min(Math.max(from, to), now);
    this.windowSpan = clamp(end - Math.min(from, to), MIN_WINDOW_MS, MAX_WINDOW_MS);
    const start = end - this.windowSpan;
    const isInside = this.moment === null ? end === now : this.moment >= start && this.moment <= end;
    if (!isInside) this.moment = start;
    this.moveWindow(end === now ? Infinity : end);
    this.notify();
  }

  play() {
    if (this.moment === null) return;
    this.playing = true;
    this.notify();
  }

  pause() {
    this.moment ??= this.now();
    this.playing = false;
    this.notify();
  }

  togglePlaying() {
    if (this.isLive || this.isPlaying) this.pause();
    else this.play();
  }

  setSpeed(speed: number) {
    this.chosenSpeed = speed;
    this.notify();
  }

  // Runs on every frame. A replay that reaches now becomes live.
  advance(ms: number) {
    const { moment } = this;
    if (moment === null) return;
    // A window that follows now would leave a paused time behind, so it stops there. A user who zoomed or moved away stays away.
    if (this.windowEnd === null && this.isInView && moment < this.window.start) this.windowEnd = moment + this.windowSpan;
    if (!this.isPlaying) return;
    const next = moment + ms * this.chosenSpeed;
    if (next >= this.now()) return this.goLive();
    this.moment = next;
    if (this.windowEnd !== null && moment <= this.windowEnd && this.moment > this.windowEnd) this.moveWindow(this.moment + this.windowSpan);
    this.notify();
  }

  zoomWindow(factor: number, anchor: number) {
    const { end } = this.window;
    const span = clamp(this.windowSpan * factor, MIN_WINDOW_MS, MAX_WINDOW_MS);
    const ratio = span / this.windowSpan;
    this.windowSpan = span;
    // While the page is live, now stays at the right edge.
    if (!this.isLive || this.windowEnd !== null) this.moveWindow(anchor + (end - anchor) * ratio);
    this.notify();
  }

  panWindow(ms: number) {
    this.moveWindow(this.window.end + ms);
    this.notify();
  }

  private moveWindow(end: number) {
    this.windowEnd = end >= this.now() ? null : end;
    this.isInView = this.moment === null || this.moment >= this.window.start;
  }

  private reveal(time: number) {
    const { start, end } = this.window;
    if (time < start) this.moveWindow(time + this.windowSpan);
    else if (time > end) this.moveWindow(time);
  }
}

export const timeline = new Timeline();
