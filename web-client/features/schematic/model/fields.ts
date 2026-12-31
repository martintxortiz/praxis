import { normalizeHexColor } from "../../../lib/color.ts";
import { clamp, isFiniteNumber, isRecord, roundTo } from "../../../lib/values.ts";
import type { Point } from "./geometry.ts";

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

export const number = (fallback: number, [min, max]: readonly [number, number], decimals = 0): Field<number> => ({
  fallback,
  read: (raw) => (isFiniteNumber(raw) ? roundTo(clamp(raw, min, max), decimals) : undefined),
});

// Null means that the user has not set it.
export const optionalNumber = ([min, max]: readonly [number, number], decimals = 0): Field<number | null> => ({
  fallback: null,
  read: (raw) => (raw === null ? null : isFiniteNumber(raw) ? roundTo(clamp(raw, min, max), decimals) : undefined),
});

export const color = <T extends string | null>(fallback: T): Field<string | T> => ({
  fallback,
  read: (raw) => {
    if (raw === "" || raw === null) return fallback;
    return typeof raw === "string" ? (normalizeHexColor(raw) ?? undefined) : undefined;
  },
});

export const point = (decimals: number): Field<Point | null> => ({
  fallback: null,
  read: (raw) =>
    isRecord(raw) && isFiniteNumber(raw.x) && isFiniteNumber(raw.y) ? { x: roundTo(raw.x, decimals), y: roundTo(raw.y, decimals) } : undefined,
});

// A list never gets shorter than its fallback.
export const list = <const F extends FieldSet>(
  fields: F,
  max: number,
  fallback: readonly ValuesOf<F>[] = [readFields(fields, {})],
): Field<readonly ValuesOf<F>[]> => ({
  fallback,
  read(raw) {
    if (!Array.isArray(raw)) return undefined;
    const items = raw.filter(isRecord).slice(0, max);
    return items.length >= fallback.length ? items.map((item) => readFields(fields, item)) : undefined;
  },
});

export const isSameValue = (a: unknown, b: unknown) =>
  a === b || (typeof a === "object" && a !== null && typeof b === "object" && b !== null && JSON.stringify(a) === JSON.stringify(b));

export function readFields<F extends FieldSet>(fields: F, raw: Readonly<Record<string, unknown>>, current?: ValuesOf<F>): ValuesOf<F> {
  return Object.fromEntries(
    Object.entries(fields).map(([key, field]) => {
      const value = field.read(raw[key]);
      return [key, value === undefined ? (current ? current[key] : field.fallback) : value];
    }),
  ) as ValuesOf<F>;
}

export function savedFields(fields: FieldSet, item: object): Record<string, unknown> {
  return Object.fromEntries(Object.entries(item).filter(([key, value]) => key in fields && !isSameValue(value, fields[key].fallback)));
}
