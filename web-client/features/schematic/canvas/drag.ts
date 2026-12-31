export interface PointerInput {
  readonly clientX: number;
  readonly clientY: number;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
}

interface DragHandlers {
  move(pointer: PointerInput): void;
  drop(): void;
  cancel?(): void;
}

export const CLICK_TOLERANCE = 3;

export const screenDistance = (a: PointerInput, b: PointerInput) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);

export interface Drag extends DragHandlers {
  readonly cursor: string;
  click?(): void;
  readonly hidesPorts?: boolean;
  // The view stays where it is when the pointer leaves the canvas.
  readonly keepsView?: boolean;
}

export const MODIFIERS = new Set(["Shift", "Control", "Meta", "Alt"]);

export const pointerWithKeys = ({ clientX, clientY }: PointerInput, { shiftKey, ctrlKey, metaKey, altKey }: KeyboardEvent): PointerInput => ({
  clientX,
  clientY,
  shiftKey,
  ctrlKey,
  metaKey,
  altKey,
});

export type HorizontalEdge = "left" | "right";

export interface DragLock {
  readonly target: HTMLElement;
  // Returns the viewport edge to lock against using the real cursor X coordinate, or null while moving normally.
  readonly edge: (clientX: number, deltaX: number) => HorizontalEdge | null;
}

export interface DragOptions {
  readonly lock?: DragLock;
}

// Distance in pixels from the viewport edge where outward movement engages pointer lock.
const EDGE_MARGIN = 4;

// Maximum single-event movement accepted right after pointer lock engages, to ignore browser cursor-warp spikes.
const LOCK_JUMP_LIMIT = 200;

// Safety timeout for cleaning up a pending pointer-lock exit listener if the browser never settles the request.
const PENDING_LOCK_CLEANUP_MS = 1000;

// Returns which viewport edge the pointer is pushing into, or null if not pushing outward at an edge.
export function horizontalEdgeAt(clientX: number, deltaX: number, viewportWidth: number): HorizontalEdge | null {
  if (viewportWidth <= 0) return null;
  if (deltaX > 0 && clientX >= viewportWidth - 1 - EDGE_MARGIN) return "right";
  if (deltaX < 0 && clientX <= EDGE_MARGIN) return "left";
  return null;
}

export function trackDrag(start: PointerInput, { move, drop, cancel }: Required<DragHandlers>, options?: DragOptions): () => void {
  const lock = options?.lock;
  let last = start;
  let rawX = start.clientX;
  let rawY = start.clientY;
  let virtualX = start.clientX;
  let virtualY = start.clientY;
  let held: PointerInput | null = null;
  let stopped = false;
  let lockRequested = false;
  let lockSettled = false;
  let wasLocked = false;
  let justLocked = false;
  let unlocking = false;
  let cancelPendingLock = false;
  let lockedEdge: HorizontalEdge | null = null;
  let inward = 0;
  const listening = new AbortController();
  const { signal } = listening;

  const isLocked = () => lock !== undefined && typeof document !== "undefined" && document.pointerLockElement === lock.target;

  const exitLock = () => {
    if (isLocked() && typeof document.exitPointerLock === "function") document.exitPointerLock();
  };

  const resetLock = () => {
    lockRequested = false;
    lockSettled = false;
    wasLocked = false;
    justLocked = false;
    unlocking = false;
    cancelPendingLock = false;
    lockedEdge = null;
    inward = 0;
  };

  const unlockInward = () => {
    if (unlocking) return;
    unlocking = true;
    exitLock();
  };

  const engageLock = () => {
    if (wasLocked) return;
    if (cancelPendingLock) {
      unlockInward();
      return;
    }
    wasLocked = true;
    lockSettled = true;
    justLocked = true;
    inward = 0;
  };

  const requestLock = (edge: HorizontalEdge) => {
    if (!lock || lockRequested || stopped) return;
    if (typeof lock.target.requestPointerLock !== "function") return;
    lockRequested = true;
    lockSettled = false;
    cancelPendingLock = false;
    lockedEdge = edge;
    inward = 0;
    try {
      const pending: unknown = lock.target.requestPointerLock();
      if (pending instanceof Promise) {
        void pending.then(
          () => {
            lockSettled = true;
            if (stopped) exitLock();
            else if (cancelPendingLock && isLocked()) unlockInward();
          },
          () => {
            lockSettled = true;
          },
        );
      }
    } catch {
      lockSettled = true;
    }
  };

  const handleLockChange = () => {
    if (stopped) return;
    if (isLocked()) {
      engageLock();
    } else if (unlocking) {
      // Programmatic unlock after pulling back away from the edge.
      resetLock();
    } else if (wasLocked) {
      // Browser exited pointer lock externally, such as when the user pressed Escape.
      resetLock();
      cancel();
    }
  };

  const handleLockError = () => {
    lockSettled = true;
  };

  const handleMove = (e: MouseEvent) => {
    if (stopped) return;
    let dx: number;
    let dy: number;
    if (isLocked()) {
      if (!wasLocked) engageLock();
      dx = e.movementX;
      dy = e.movementY;
      if (justLocked && (dx !== 0 || dy !== 0)) {
        justLocked = false;
        if (Math.abs(dx) > LOCK_JUMP_LIMIT || Math.abs(dy) > LOCK_JUMP_LIMIT) return;
      }
      virtualX += dx;
      virtualY += dy;
      if (!unlocking && lockedEdge !== null) {
        const pulledInward = lockedEdge === "right" ? -dx : dx;
        if (pulledInward > 0) {
          inward += pulledInward;
          if (inward > CLICK_TOLERANCE) unlockInward();
        } else if (pulledInward < 0) {
          inward = 0;
        }
      }
    } else {
      dx = e.clientX - rawX;
      dy = e.clientY - rawY;
      rawX = e.clientX;
      rawY = e.clientY;
      virtualX += dx;
      virtualY += dy;
      if (lockRequested && !lockSettled && lockedEdge !== null) {
        const pulledInward = lockedEdge === "right" ? -dx : dx;
        if (pulledInward > 0) cancelPendingLock = true;
      }
    }

    const next = { clientX: virtualX, clientY: virtualY, shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey };
    if (held && screenDistance(held, next) > CLICK_TOLERANCE) held = null;
    const { shiftKey, ctrlKey, metaKey, altKey } = held ?? e;
    last = { clientX: virtualX, clientY: virtualY, shiftKey, ctrlKey, metaKey, altKey };
    move(last);
    if (lock && !lockRequested && !stopped) {
      const edge = lock.edge(rawX, dx);
      if (edge !== null) requestLock(edge);
    }
  };

  const handleKey = (e: KeyboardEvent) => {
    if (e.type === "keydown" && e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      cancel();
    } else if (MODIFIERS.has(e.key)) {
      if (e.key === "Alt") e.preventDefault();
      if (e.type === "keyup") {
        held ??= last;
        return;
      }
      held = null;
      last = pointerWithKeys(last, e);
      move(last);
    }
  };

  window.addEventListener("mousemove", handleMove, { signal });
  window.addEventListener("mouseup", drop, { signal });
  window.addEventListener("blur", cancel, { signal });
  window.addEventListener("keydown", handleKey, { signal, capture: true });
  window.addEventListener("keyup", handleKey, { signal, capture: true });
  if (lock && typeof document !== "undefined") {
    document.addEventListener("pointerlockchange", handleLockChange, { signal });
    document.addEventListener("pointerlockerror", handleLockError, { signal });
  }

  return () => {
    if (stopped) return;
    stopped = true;
    listening.abort();
    exitLock();
    // If pointer lock was requested before release and has not settled, exit it once it completes.
    if (lock && lockRequested && !lockSettled && typeof document !== "undefined") {
      const cleanup = new AbortController();
      const timer = setTimeout(() => cleanup.abort(), PENDING_LOCK_CLEANUP_MS);
      const settle = () => {
        clearTimeout(timer);
        cleanup.abort();
        exitLock();
      };
      document.addEventListener("pointerlockchange", settle, { signal: cleanup.signal });
      document.addEventListener("pointerlockerror", settle, { signal: cleanup.signal });
    }
  };
}
