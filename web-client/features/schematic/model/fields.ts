import { normalizeHexColor } from "../../../lib/color.ts";
import { clamp, isFiniteNumber, isRecord, roundTo } from "../../../lib/values.ts";

/**
 * One editable property of a widget or connection.
 * `fallback` is the value when nothing was saved. `read` checks a value we do not trust
 * (saved data, form input) and returns undefined when it cannot be used.
 */
export interface Field<T> {
  readonly fallback: T;
  readonly read: (raw: unknown) => T | undefined;
}

export type FieldSet = Readonly<Record<string, Field<unknown>>>;
export type ValuesOf<F extends FieldSet> = { readonly [K in keyof F]: F[K] extends Field<infer T> ? T : never };

export const text = (fallback = ""): Field<string> => ({
  fallback,
  read: (raw) => (typeof raw === "string" ? raw : undefined),
});

export const flag = (fallback: boolean): Field<boolean> => ({
  fallback,
  read: (raw) => (typeof raw === "boolean" ? raw : undefined),
});

export const choice = <const T extends string>(options: readonly T[], fallback: T): Field<T> => ({
  fallback,
  read: (raw) => options.find((option) => option === raw),
});

/** Out-of-range numbers are clamped rather than rejected. */
export const number = (fallback: number, [min, max]: readonly [number, number], decimals = 0): Field<number> => ({
  fallback,
  read: (raw) => (isFiniteNumber(raw) ? roundTo(clamp(raw, min, max), decimals) : undefined),
});

/** An empty value means "back to the fallback", which for optional colours is null. */
export const color = <T extends string | null>(fallback: T): Field<string | T> => ({
  fallback,
  read: (raw) => {
    if (raw === "" || raw === null) return fallback;
    return typeof raw === "string" ? (normalizeHexColor(raw) ?? undefined) : undefined;
  },
});

/** One to `max` items that each have the same fields. The fallback is one item with only fallbacks. */
export const list = <const F extends FieldSet>(fields: F, max: number): Field<readonly ValuesOf<F>[]> => ({
  fallback: [readFields(fields, {})],
  read(raw) {
    const items = Array.isArray(raw) ? raw.filter(isRecord).slice(0, max) : [];
    return items.length > 0 ? items.map((item) => readFields(fields, item)) : undefined;
  },
});

/** Lists are made again by every read, so they are compared by what is in them. */
export const isSameValue = (a: unknown, b: unknown) => a === b || (Array.isArray(a) && Array.isArray(b) && JSON.stringify(a) === JSON.stringify(b));

/** Reads every field from `raw`, keeping the `current` value (or the fallback) wherever `raw` has nothing usable. */
export function readFields<F extends FieldSet>(fields: F, raw: Readonly<Record<string, unknown>>, current?: ValuesOf<F>): ValuesOf<F> {
  return Object.fromEntries(
    Object.entries(fields).map(([key, field]) => {
      const value = field.read(raw[key]);
      return [key, value === undefined ? (current ? current[key] : field.fallback) : value];
    }),
  ) as ValuesOf<F>;
}

/** The fields worth saving: everything that differs from its fallback. */
export function savedFields(fields: FieldSet, item: object): Record<string, unknown> {
  return Object.fromEntries(Object.entries(item).filter(([key, value]) => key in fields && !isSameValue(value, fields[key].fallback)));
}
