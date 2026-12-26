/** Choosing the values at the top and bottom of a plot. */

export type Range = [min: number, max: number];

/** Distances between labels that are easy to read: 1, 2 and 5, times any power of ten. */
export const STEPS = Array.from({ length: 28 }, (_, i) => i - 12).flatMap((power) => [1, 2, 5].map((digit) => Number(`${digit}e${power}`)));

/** Decimals needed to write multiples of one of the steps above. */
export const decimalsOf = (step: number) => Math.max(0, -Math.floor(Math.log10(step) + 1e-9));

/** The limits are rounded to about this part of the height. */
const PARTS = 10;
const MARGIN = 0.04;
/** Zooms in only when the values need less than this part of the height. */
const SHRINK_BELOW = 0.5;
/** Smallest height, as a part of the values. Closer together, numbers are too coarse to count from one label to the next. */
const PRECISION = 1e-11;

/** The range between two limits in any order. Null when they are too close together to draw a scale between them. */
export function fixedRange(a: number, b: number): Range | null {
  const range: Range = [Math.min(a, b), Math.max(a, b)];
  return range[1] - range[0] > Math.max(Math.abs(a), Math.abs(b)) * PRECISION ? range : null;
}

/** A range of whole steps around the values. Keeps the previous one while it still fits, so that the scale does not move all the time. */
export function stableRange(previous: Range | null, min: number, max: number): Range {
  const span = Math.max(max - min || Math.abs(max) * 0.1 || 1, Math.max(Math.abs(min), Math.abs(max)) * PRECISION);
  const step = STEPS.find((candidate) => candidate >= span / PARTS) ?? span;
  const next: Range = [Math.floor((min - span * MARGIN) / step) * step, Math.ceil((max + span * MARGIN) / step) * step];
  if (!previous || !(min >= previous[0] && max <= previous[1])) return next;
  return next[1] - next[0] < (previous[1] - previous[0]) * SHRINK_BELOW ? next : previous;
}
