import { readStored, writeStored } from "../../lib/storage.ts";
import { clamp, isFiniteNumber } from "../../lib/values.ts";
import { DELAY_MS, type TimeSpan } from "../channels/history.ts";

export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
const LENGTH_KEY = "praxis:timeline-range";
const LENGTH_LIMITS = [10 * SECOND, 365 * DAY] as const;
const DURATION_LIMITS = [100, DAY] as const;
// Closer to now than this, a replay would have to ask for new samples all the time.
const CAUGHT_UP_MS = 2 * SECOND;

export const SPEEDS = [0.1, 0.5, 1, 2, 5, 10] as const;

const within = (ms: number, [min, max]: readonly [number, number]) => clamp(Math.round(ms), min, max);
const storedLength = () => {
  const stored = readStored(LENGTH_KEY);
  return isFiniteNumber(stored) ? within(stored, LENGTH_LIMITS) : HOUR;
};

// A workspace shows one moment. It is now while the timeline is live, and a moment of the past after a pause.
// Every widget shows that moment, and a chart shows the time that leads up to it.
export class Timeline {
  // The right edge of the timeline during a pause or replay. It is null while the timeline is live and ends now.
  private stoppedEnd: number | null = null;
  private moment = 0;
  private playing = false;
  private length = storedLength();
  private chosenDuration: number | null = null;
  private chosenSpeed = 1;
  private bars = 0;
  private readonly listeners = new Set<() => void>();

  // Like the live charts, which wait a moment for the newest samples.
  now() {
    return Date.now() - DELAY_MS;
  }

  get at(): number | null {
    return this.isLive ? null : this.moment;
  }

  get isLive() {
    return this.stoppedEnd === null;
  }

  get isPlaying() {
    return this.playing;
  }

  get speed() {
    return this.chosenSpeed;
  }

  // How much time the charts show, once the user has zoomed them. Null means that each chart shows the time it was saved with.
  get duration() {
    return this.chosenDuration;
  }

  // The part of time that the timeline covers.
  get window(): TimeSpan {
    const end = this.stoppedEnd ?? this.now();
    return { start: end - this.length, end };
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  private notify() {
    for (const listener of this.listeners) listener();
  }

  // A time can only be chosen while a timeline is on the screen, because nothing else tells that a time is in the past.
  // The next workspace shows the same moment, so closing one does not go live.
  show(): () => void {
    this.bars++;
    return () => void this.bars--;
  }

  goLive() {
    this.stoppedEnd = null;
    this.playing = false;
    this.notify();
  }

  pause() {
    if (!this.bars) return;
    this.stop();
    this.playing = false;
    this.notify();
  }

  // Goes on from the shown moment.
  play() {
    if (this.isLive || this.playing) return;
    this.playing = true;
    this.notify();
  }

  togglePlaying() {
    if (this.isLive || this.playing) this.pause();
    else this.play();
  }

  setSpeed(speed: number) {
    this.chosenSpeed = speed;
    this.notify();
  }

  // A replay that catches up with now is live again.
  advance(ms: number) {
    if (!this.playing || !Number.isFinite(ms) || ms <= 0) return;
    const next = this.moment + ms * this.chosenSpeed;
    if (this.chosenSpeed >= 1 && next >= this.now() - CAUGHT_UP_MS) return this.goLive();
    this.moveTo(next);
    this.notify();
  }

  // Choosing a time stops a live timeline there.
  goTo(time: number) {
    if (!this.bars || !Number.isFinite(time)) return;
    const next = Math.min(Math.round(time), this.now());
    if (this.at === next) return;
    this.stop();
    this.moveTo(next);
    this.notify();
  }

  setDuration(ms: number | null) {
    const next = ms === null ? null : within(ms, DURATION_LIMITS);
    if (next === this.chosenDuration) return;
    this.chosenDuration = next;
    this.notify();
  }

  // The shown moment keeps its place on the timeline, so a zoom never changes what the widgets show.
  setLength(ms: number) {
    const next = within(ms, LENGTH_LIMITS);
    if (!Number.isFinite(next) || next === this.length) return;
    if (this.stoppedEnd !== null) {
      this.stoppedEnd = Math.min(this.moment + (this.stoppedEnd - this.moment) * (next / this.length), this.now());
    }
    this.length = next;
    writeStored(LENGTH_KEY, next);
    this.notify();
  }

  zoom(factor: number) {
    this.setLength(this.length * factor);
  }

  // Shows another part of time. The shown moment stays on the timeline, at its edge if it has to.
  pan(ms: number) {
    if (this.stoppedEnd === null || !Number.isFinite(ms)) return;
    this.stoppedEnd = Math.min(this.stoppedEnd + ms, this.now());
    this.moment = clamp(this.moment, this.stoppedEnd - this.length, this.stoppedEnd);
    this.notify();
  }

  private stop() {
    if (this.isLive) this.stoppedEnd = this.moment = this.now();
  }

  private moveTo(time: number) {
    const { start, end } = this.window;
    this.moment = time;
    // The timeline follows a moment that leaves it, and shows as much time before it as after it.
    if (time < start || time > end) this.stoppedEnd = Math.min(time + this.length / 2, this.now());
  }
}

export const timeline = new Timeline();
