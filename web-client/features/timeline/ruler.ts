import { formatDay } from "../../lib/values.ts";
import type { Clock } from "./clock.ts";
import { clockOrigin, clockParts, clockTime } from "./labels.ts";
import { DAY, HOUR, MINUTE, SECOND } from "./timeline.ts";

const LABEL_PIXELS = 110;
// IBM Plex Mono at 13 pixels.
export const LETTER_PIXELS = 7.8;
const LABEL_GAP = 7;

// The time between two labels, and the number of parts that the small ticks divide it into.
const STEPS = [
  [SECOND, 10],
  [2 * SECOND, 10],
  [5 * SECOND, 10],
  [10 * SECOND, 10],
  [15 * SECOND, 15],
  [30 * SECOND, 15],
  [MINUTE, 12],
  [2 * MINUTE, 12],
  [5 * MINUTE, 10],
  [10 * MINUTE, 10],
  [15 * MINUTE, 15],
  [30 * MINUTE, 15],
  [HOUR, 12],
  [2 * HOUR, 12],
  [3 * HOUR, 12],
  [6 * HOUR, 12],
  [12 * HOUR, 12],
  [DAY, 12],
  [2 * DAY, 12],
  [7 * DAY, 14],
  [30 * DAY, 15],
  [90 * DAY, 15],
] as const;

interface Ruler {
  readonly labels: readonly { readonly x: number; readonly text: string }[];
  readonly ticks: readonly number[];
}

export const halfWidth = (text: string) => (text.length * LETTER_PIXELS) / 2;

function labelAt(time: number, step: number, clock: Clock): string {
  const text = clockTime(time, clock, step < MINUTE ? 8 : 5);
  if (clock.mode === "mission" || (step < DAY && !/^00:00(:00)?$/.test(text))) return text;
  // Midnight shows the day that starts there, without its year.
  return formatDay(clockParts(time, SECOND, clock).date, "UTC").replace(/ \d+$/, "");
}

// Labels at round times of the clock, with small ticks between them. A label that does not fit is left out.
export function rulerOf({ start, end, width }: { readonly start: number; readonly end: number; readonly width: number }, clock: Clock): Ruler {
  const perPixel = (end - start) / width;
  const [step, parts] = STEPS.find(([step]) => step >= perPixel * LABEL_PIXELS) ?? STEPS[STEPS.length - 1];
  const small = step / parts;
  // One offset for the full line. After a clock change inside it, the labels still show the right time.
  const origin = clockOrigin(clock, end);
  const labels: { x: number; text: string }[] = [];
  const ticks: number[] = [];
  let clear = 0;
  for (let i = Math.ceil((start - origin) / small); i * small + origin <= end; i++) {
    const time = i * small + origin;
    const x = Math.round((time - start) / perPixel);
    if (i % parts === 0) {
      const text = labelAt(time, step, clock);
      const half = halfWidth(text) + LABEL_GAP;
      if (x - half >= clear && x <= width - half) {
        while (ticks.length > 0 && ticks[ticks.length - 1] > x - half) ticks.pop();
        labels.push({ x, text });
        clear = x + half;
        continue;
      }
    }
    if (x >= clear) ticks.push(x);
  }
  return { labels, ticks };
}
