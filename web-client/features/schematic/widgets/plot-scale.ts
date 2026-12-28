export type Range = [min: number, max: number];

export const STEPS = Array.from({ length: 28 }, (_, i) => i - 12).flatMap((power) => [1, 2, 5].map((digit) => Number(`${digit}e${power}`)));

export const decimalsOf = (step: number) => Math.max(0, -Math.floor(Math.log10(step) + 1e-9));

const PARTS = 10;
const MARGIN = 0.04;
const SHRINK_BELOW = 0.5;
const PRECISION = 1e-11;

export function fixedRange(a: number, b: number): Range | null {
  const range: Range = [Math.min(a, b), Math.max(a, b)];
  return range[1] - range[0] > Math.max(Math.abs(a), Math.abs(b)) * PRECISION ? range : null;
}

export function stableRange(previous: Range | null, min: number, max: number): Range {
  const span = Math.max(max - min || Math.abs(max) * 0.1 || 1, Math.max(Math.abs(min), Math.abs(max)) * PRECISION);
  const step = STEPS.find((candidate) => candidate >= span / PARTS) ?? span;
  const next: Range = [Math.floor((min - span * MARGIN) / step) * step, Math.ceil((max + span * MARGIN) / step) * step];
  if (!previous || !(min >= previous[0] && max <= previous[1])) return next;
  return next[1] - next[0] < (previous[1] - previous[0]) * SHRINK_BELOW ? next : previous;
}
