import { HISTORY_COALESCE_MS, HISTORY_LIMIT } from "./types.ts";

export interface HistoryState<T> {
  past: readonly T[];
  present: T;
  future: readonly T[];
  lastGroup: string | null;
  lastAt: number;
}

export function createHistory<T>(present: T): HistoryState<T> {
  return { past: [], present, future: [], lastGroup: null, lastAt: 0 };
}

export function pushHistory<T>(
  history: HistoryState<T>,
  next: T,
  {
    group = null,
    now = Date.now(),
    coalesceMs = HISTORY_COALESCE_MS,
    limit = HISTORY_LIMIT,
  }: { group?: string | null; now?: number; coalesceMs?: number; limit?: number } = {},
): HistoryState<T> {
  if (next === history.present) return history;
  if (group !== null && history.lastGroup === group && now - history.lastAt <= coalesceMs && history.past.length > 0) {
    return { ...history, present: next, future: [], lastAt: now };
  }
  const past =
    history.past.length >= limit
      ? [...history.past.slice(history.past.length - limit + 1), history.present]
      : [...history.past, history.present];
  return { past, present: next, future: [], lastGroup: group, lastAt: now };
}

export function undoHistory<T>(history: HistoryState<T>): HistoryState<T> | null {
  if (history.past.length === 0) return null;
  return {
    past: history.past.slice(0, -1),
    present: history.past[history.past.length - 1],
    future: [history.present, ...history.future],
    lastGroup: null,
    lastAt: 0,
  };
}

export function redoHistory<T>(history: HistoryState<T>): HistoryState<T> | null {
  if (history.future.length === 0) return null;
  const [next, ...rest] = history.future;
  return {
    past: [...history.past, history.present],
    present: next,
    future: rest,
    lastGroup: null,
    lastAt: 0,
  };
}

/** Single-flight saver that coalesces rapid updates to the latest snapshot. */
export function createLatestSaver<T>(
  save: (value: T) => Promise<{ ok: true } | { ok: false; error: string }>,
  onError?: (error: string | null) => void,
) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let queued: { value: T } | null = null;
  let inFlight = false;

  const drain = async () => {
    if (inFlight) return;
    inFlight = true;
    try {
      while (queued && timer === null) {
        const next = queued;
        queued = null;
        let res: { ok: true } | { ok: false; error: string };
        try {
          res = await save(next.value);
        } catch {
          res = { ok: false, error: "Couldn’t save schematic." };
        }
        if (!queued) onError?.(res.ok ? null : res.error);
      }
    } finally {
      inFlight = false;
    }
  };

  return {
    schedule(value: T, delayMs = 0) {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      queued = { value };
      if (delayMs <= 0) {
        void drain();
      } else {
        timer = setTimeout(() => {
          timer = null;
          void drain();
        }, delayMs);
      }
    },
    flush() {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
        void drain();
      }
    },
  };
}

export interface DragPointerState {
  clientX: number;
  clientY: number;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
}

export interface WindowDragOptions {
  initialPoint?: { clientX: number; clientY: number };
  onCancel?: () => void;
  trackModifiers?: boolean;
}

const MODIFIER_KEYS = new Set(["Shift", "Control", "Meta", "Alt"]);

/** Shared window mouse-drag lifecycle for resizing, pan, marquee, connections, and segment drags. */
export function startWindowDrag(
  container: HTMLElement | null,
  cursor: string,
  onMove?: (e: DragPointerState) => void,
  onEnd?: () => void,
  options?: WindowDragOptions,
): () => void {
  let active = true;
  let lastX = options?.initialPoint?.clientX ?? null;
  let lastY = options?.initialPoint?.clientY ?? null;

  if (container && cursor) container.style.cursor = cursor;

  const handleMove = (e: MouseEvent) => {
    lastX = e.clientX;
    lastY = e.clientY;
    onMove?.(e);
  };

  const handleKey = (e: KeyboardEvent) => {
    if (!active) return;
    if (e.type === "keydown" && e.code === "Escape" && options?.onCancel) {
      e.preventDefault();
      e.stopPropagation();
      cleanup();
      options.onCancel();
      return;
    }
    if (options?.trackModifiers && MODIFIER_KEYS.has(e.key)) {
      if (e.key === "Alt") e.preventDefault();
      if (onMove && lastX !== null && lastY !== null) {
        onMove({
          clientX: lastX,
          clientY: lastY,
          shiftKey: e.shiftKey,
          ctrlKey: e.ctrlKey,
          metaKey: e.metaKey,
          altKey: e.altKey,
        });
      }
    }
  };

  const listenKeys = Boolean(options?.trackModifiers || options?.onCancel);
  const cleanup = () => {
    if (!active) return;
    active = false;
    if (container && cursor) container.style.cursor = "";
    if (onMove) window.removeEventListener("mousemove", handleMove);
    if (listenKeys) {
      window.removeEventListener("keydown", handleKey, true);
      window.removeEventListener("keyup", handleKey, true);
    }
    window.removeEventListener("mouseup", finish);
    window.removeEventListener("blur", finish);
  };

  const finish = () => {
    cleanup();
    onEnd?.();
  };

  if (onMove) window.addEventListener("mousemove", handleMove);
  if (listenKeys) {
    window.addEventListener("keydown", handleKey, true);
    window.addEventListener("keyup", handleKey, true);
  }
  window.addEventListener("mouseup", finish);
  window.addEventListener("blur", finish);
  return cleanup;
}
