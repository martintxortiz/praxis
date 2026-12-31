import { readStored, writeStored } from "../../lib/storage.ts";
import { clamp, isFiniteNumber, nextStep } from "../../lib/values.ts";
import { DELAY_MS, type TimeSpan } from "../channels/history.ts";

export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
const LENGTH_KEY = "praxis:timeline-range";
const LENGTH_LIMITS = [10 * SECOND, 365 * DAY] as const;
// Closer to now than this, a replay would have to ask for new samples all the time.
const CAUGHT_UP_MS = 2 * SECOND;

export const SPEEDS = [0.1, 0.5, 1, 2, 5, 10] as const;

const within = (ms: number, [min, max]: readonly [number, number]) => clamp(Math.round(ms), min, max);
const storedLength = () => {
  const stored = readStored(LENGTH_KEY);
  return isFiniteNumber(stored) ? within(stored, LENGTH_LIMITS) : HOUR;
};

// A workspace shows one moment. It is now while the timeline is live, and a moment of the past after a pause.
// Every widget shows that moment, and every chart marks it with a line.
export class Timeline {
  // The right edge of the timeline during a pause or replay. It is null while the timeline is live and ends now.
  private stoppedEnd: number | null = null;
  // A start and an end that the user chose. The timeline then plays that part of time like a recording.
  private chosen: TimeSpan | null = null;
  private moment = 0;
  private playing = false;
  private length = storedLength();
  private chosenSpeed = 1;
  private pointedTime: number | null = null;
  private seekCount = 0;
  private bars = 0;
  private readonly listeners = new Set<() => void>();
  private readonly pointListeners = new Set<() => void>();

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

  get recording(): TimeSpan | null {
    return this.chosen;
  }

  // Changes each time the user chooses a moment, but not while a replay moves by itself.
  get seeks() {
    return this.seekCount;
  }

  // The part of time that the timeline covers.
  get window(): TimeSpan {
    if (this.chosen) return this.chosen;
    const end = this.stoppedEnd ?? this.now();
    return { start: end - this.length, end };
  }

  // The time under the pointer, on the timeline or in a chart. All of them mark it.
  get pointed(): number | null {
    return this.pointedTime;
  }

  point(time: number | null) {
    if (time === this.pointedTime) return;
    this.pointedTime = time;
    for (const listener of this.pointListeners) listener();
  }

  onPoint = (listener: () => void): (() => void) => {
    this.pointListeners.add(listener);
    return () => void this.pointListeners.delete(listener);
  };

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
    this.stoppedEnd = this.chosen = null;
    this.playing = false;
    this.notify();
  }

  pause() {
    if (!this.bars) return;
    this.stop();
    this.playing = false;
    this.notify();
  }

  // Goes on from the shown moment. A recording that is at its end starts again.
  play() {
    if (this.isLive || this.playing) return;
    if (this.chosen && this.moment >= this.chosen.end) this.goTo(this.chosen.start);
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

  changeSpeed(direction: 1 | -1) {
    this.setSpeed(nextStep(SPEEDS, this.chosenSpeed, direction));
  }

  // A replay that catches up with now is live again, and a recording stops at its end.
  advance(ms: number) {
    if (!this.playing || !Number.isFinite(ms) || ms <= 0) return;
    const next = this.moment + ms * this.chosenSpeed;
    if (this.chosen && next >= this.chosen.end) {
      this.moment = this.chosen.end;
      this.playing = false;
    } else {
      if (this.chosenSpeed >= 1 && next >= this.now() - CAUGHT_UP_MS) return this.goLive();
      this.moveTo(next);
    }
    this.notify();
  }

  // Choosing a time stops a live timeline there. A time outside a recording leaves the recording.
  goTo(time: number) {
    if (!this.bars || !Number.isFinite(time)) return;
    const next = Math.min(Math.round(time), this.now());
    this.seekCount++;
    this.stop();
    if (this.chosen && (next < this.chosen.start || next > this.chosen.end)) this.chosen = null;
    this.moveTo(next);
    this.notify();
  }

  // Moves the shown moment by a little, and never out of a recording.
  step(ms: number) {
    // Nothing is later than now.
    if (this.isLive && ms > 0) return;
    const next = (this.at ?? this.now()) + ms;
    this.goTo(this.chosen ? clamp(next, this.chosen.start, this.chosen.end) : next);
  }

  // A range that ends now keeps the timeline live. Any other range is played like a recording.
  setRange(start: number, end: number) {
    if (!this.bars || !Number.isFinite(start) || !Number.isFinite(end)) return;
    const now = this.now();
    const last = Math.min(Math.round(end), now);
    const length = within(last - start, LENGTH_LIMITS);
    const first = last - length;
    if (last >= now - CAUGHT_UP_MS) {
      this.chosen = null;
      this.length = length;
      writeStored(LENGTH_KEY, length);
      if (this.isLive) return this.notify();
    } else {
      this.chosen = { start: first, end: last };
    }
    const at = this.at ?? first;
    this.stoppedEnd = last;
    this.moment = at < first || at > last ? first : at;
    this.seekCount++;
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
