export type Range = [min: number, max: number];

export const STEPS = Array.from({ length: 28 }, (_, i) => i - 12).flatMap((power) => [1, 2, 5].map((digit) => Number(`${digit}e${power}`)));

// Each step divides the next one. So a narrow chart marks fewer times than a wide one, but never different times.
const HOURS = [1, 3, 6, 12, 24, 168].map((hours) => hours * 3600);
export const TIME_STEPS_MS = [1, 5, 15, 30, 60, 300, 900, 1800, ...HOURS].map((seconds) => seconds * 1000);

// A step longer than the chart may mark no time at all. Every second mark of the step below it always fits.
export const markedStep = (step: number, range: number, steps: readonly number[]) =>
  step <= range ? step : 2 * (steps[steps.indexOf(step) - 1] ?? step / 2);

const MAX_STEPS = 10_000;

export function wholeSteps(min: number, max: number, step: number): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max) || !Number.isFinite(step) || step <= 0 || max < min) return [];
  const first = Math.ceil(min / step);
  const count = Math.min(MAX_STEPS, Math.max(0, Math.floor(max / step) - first + 1));
  return Array.from({ length: count }, (_, i) => (first + i) * step);
}

export const decimalsOf = (step: number) => Math.max(0, -Math.floor(Math.log10(step) + 1e-9));

const PARTS = 10;
const MARGIN = 0.04;
const SHRINK_BELOW = 0.5;
const PRECISION = 1e-11;

export function fixedRange(a: number, b: number): Range | null {
  const range: Range = [Math.min(a, b), Math.max(a, b)];
  return range[1] - range[0] > Math.max(Math.abs(a), Math.abs(b)) * PRECISION ? range : null;
}

export interface Limits {
  readonly min: number | null;
  readonly max: number | null;
}

// A limit that is not set follows the values.
export function withLimits(auto: Range | null, { min, max }: Limits): Range | null {
  if (min !== null && max !== null) return fixedRange(min, max) ?? auto;
  if (!auto) return null;
  const range: Range = [min ?? auto[0], max ?? auto[1]];
  return range[1] > range[0] ? range : auto;
}

export function stableRange(previous: Range | null, min: number, max: number): Range {
  const span = Math.max(max - min || Math.abs(max) * 0.1 || 1, Math.max(Math.abs(min), Math.abs(max)) * PRECISION);
  const step = STEPS.find((candidate) => candidate >= span / PARTS) ?? span;
  const next: Range = [Math.floor((min - span * MARGIN) / step) * step, Math.ceil((max + span * MARGIN) / step) * step];
  if (!previous || !(min >= previous[0] && max <= previous[1])) return next;
  return next[1] - next[0] < (previous[1] - previous[0]) * SHRINK_BELOW ? next : previous;
}
