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

// Only workspace widgets use the replay time. A null window means real time.
export class Timeline {
  private fixed: TimeSpan | null = null;
  private moment = 0;
  private playing = false;
  private liveSpan = storedRange();
  private bars = 0;
  private chosenSpeed = 1;
  private chosenClock: Clock = readStored(CLOCK_KEY) === "local" ? { mode: "local", zero: null } : UTC;
  private readonly listeners = new Set<() => void>();

  // Like the live charts, which wait a moment for the newest samples.
  now() {
    return Date.now() - DELAY_MS;
  }

  get at(): number | null {
    return this.fixed ? this.moment : null;
  }

  get isLive() {
    return this.fixed === null;
  }

  get isPlaying() {
    return this.playing;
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
    if (this.fixed) return this.fixed;
    const end = this.now();
    return { start: end - this.liveSpan, end };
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
      if (--this.bars === 0) this.goLive();
    };
  }

  goLive() {
    this.fixed = null;
    this.playing = false;
    this.notify();
  }

  // Freezing at the right edge preserves the last reading. Play starts the loop at the left edge.
  pause() {
    if (!this.bars) return;
    if (!this.fixed) {
      this.fixed = this.window;
      this.moment = this.fixed.end;
    }
    this.playing = false;
    this.notify();
  }

  play() {
    if (!this.fixed || this.playing) return;
    if (this.moment === this.fixed.end) this.moment = this.fixed.start;
    this.playing = true;
    this.notify();
  }

  togglePlaying() {
    if (this.isLive || this.isPlaying) this.pause();
    else this.play();
  }

  setSpeed(speed: number) {
    if (!Number.isFinite(speed)) return;
    this.chosenSpeed = clamp(speed, SPEEDS[0], SPEEDS[SPEEDS.length - 1]);
    this.notify();
  }

  advance(ms: number) {
    if (!this.fixed || !this.playing || !Number.isFinite(ms) || ms <= 0) return;
    const { start, end } = this.fixed;
    // Keep the part of the frame after the loop boundary, even at high speed.
    this.moment = start + ((this.moment - start + ms * this.chosenSpeed) % (end - start));
    this.notify();
  }

  goTo(time: number) {
    if (!this.fixed || !Number.isFinite(time)) return;
    const next = clamp(time, this.fixed.start, this.fixed.end);
    if (this.moment === next) return;
    this.moment = next;
    this.notify();
  }

  setRange(length: number) {
    if (!Number.isFinite(length)) return;
    const span = clamp(Math.round(length), MIN_WINDOW_MS, MAX_WINDOW_MS);
    if (this.fixed) return this.cover(this.fixed.end - span, this.fixed.end);
    if (span === this.liveSpan) return;
    this.liveSpan = span;
    writeStored(RANGE_KEY, span);
    this.notify();
  }

  // The fields show whole seconds. Drop hidden milliseconds at the other edge when typing a bound.
  // If the bounds cross, move the other edge by the previous duration.
  setStart(time: number) {
    if (!this.fixed) return;
    const end = Math.floor(this.fixed.end / SECOND) * SECOND;
    const duration = this.fixed.end - this.fixed.start;
    const latest = Math.floor(this.now() / SECOND) * SECOND;
    this.cover(time, isLength(end - time) ? end : Math.min(time + duration, latest));
  }

  setEnd(time: number) {
    if (!this.fixed) return;
    const start = Math.floor(this.fixed.start / SECOND) * SECOND;
    const duration = this.fixed.end - this.fixed.start;
    this.cover(isLength(time - start) ? start : time - duration, time);
  }

  zoomTo(from: number, to: number) {
    if (!this.fixed) return;
    this.cover(Math.min(from, to), Math.max(from, to));
  }

  zoomWindow(factor: number, anchor: number) {
    if (!this.fixed) return;
    const { start, end } = this.fixed;
    const span = clamp(Math.round((end - start) * factor), MIN_WINDOW_MS, MAX_WINDOW_MS);
    const right = anchor + (end - anchor) * (span / (end - start));
    this.cover(right - span, right);
  }

  panWindow(ms: number) {
    if (!this.fixed) return;
    this.cover(this.fixed.start + ms, this.fixed.end + ms);
  }

  private cover(left: number, right: number) {
    if (!this.fixed || !Number.isFinite(left) || !Number.isFinite(right)) return;
    const end = Math.min(Math.round(right), this.now());
    const start = end - clamp(Math.round(right - left), MIN_WINDOW_MS, MAX_WINDOW_MS);
    if (start === this.fixed.start && end === this.fixed.end) return;
    this.fixed = { start, end };
    if (this.moment < start || this.moment > end) this.moment = start;
    this.notify();
  }
}

export const timeline = new Timeline();
