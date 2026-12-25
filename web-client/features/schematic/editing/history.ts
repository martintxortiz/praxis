/** Undo and redo. A history is never modified, only replaced. */
export interface History<T> {
  readonly past: readonly T[];
  readonly present: T;
  readonly future: readonly T[];
  /** The last change, so that quick repeats of it (such as typing) become one undo step. */
  readonly lastChange?: { readonly group: string; readonly time: number };
}

const LIMIT = 100;
const GROUPING_MS = 500;

export const createHistory = <T>(present: T): History<T> => ({ past: [], present, future: [] });

/** Adds a change. Changes with the same `group` in quick succession are undone together. */
export function record<T>(history: History<T>, present: T, group?: string, time = Date.now()): History<T> {
  if (present === history.present) return history;
  const { past, lastChange } = history;
  const isRepeat = group !== undefined && lastChange?.group === group && time - lastChange.time <= GROUPING_MS;
  return {
    past: isRepeat ? past : [...past, history.present].slice(-LIMIT),
    present,
    future: [],
    lastChange: group === undefined ? undefined : { group, time },
  };
}

export function undo<T>({ past, present, future }: History<T>): History<T> | null {
  return past.length === 0 ? null : { past: past.slice(0, -1), present: past[past.length - 1], future: [present, ...future] };
}

export function redo<T>({ past, present, future }: History<T>): History<T> | null {
  return future.length === 0 ? null : { past: [...past, present], present: future[0], future: future.slice(1) };
}
