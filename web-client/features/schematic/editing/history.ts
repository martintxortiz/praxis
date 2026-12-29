export interface History<T> {
  readonly past: readonly T[];
  readonly present: T;
  readonly future: readonly T[];
  readonly lastChange?: { readonly group: string; readonly time: number; readonly interaction: number | null };
}

interface Change<T> {
  readonly group?: string;
  readonly time?: number;
  readonly interaction?: number | null;
  readonly isSame?: (a: T, b: T) => boolean;
}

const LIMIT = 100;
const GROUPING_MS = 500;

export const createHistory = <T>(present: T): History<T> => ({ past: [], present, future: [] });

// Repeats of a change are a single step when they belong to one interaction, such as a slow drag.
// Without an interaction, they are a single step while they follow each other quickly. A step that ends where it started is dropped.
export function record<T>(history: History<T>, present: T, { group, time = Date.now(), interaction = null, isSame }: Change<T> = {}): History<T> {
  if (present === history.present) return history;
  const { past, lastChange } = history;
  const belongsTo = (last: NonNullable<typeof lastChange>) =>
    interaction === null || last.interaction === null ? time - last.time <= GROUPING_MS : interaction === last.interaction;
  const isRepeat = group !== undefined && lastChange?.group === group && belongsTo(lastChange);
  const start = past.at(-1);
  if (isRepeat && start !== undefined && isSame?.(start, present)) return { past: past.slice(0, -1), present: start, future: [] };
  return {
    past: isRepeat ? past : [...past, history.present].slice(-LIMIT),
    present,
    future: [],
    lastChange: group === undefined ? undefined : { group, time, interaction },
  };
}

export function undo<T>({ past, present, future }: History<T>): History<T> | null {
  return past.length === 0 ? null : { past: past.slice(0, -1), present: past[past.length - 1], future: [present, ...future] };
}

export function redo<T>({ past, present, future }: History<T>): History<T> | null {
  return future.length === 0 ? null : { past: [...past, present], present: future[0], future: future.slice(1) };
}
