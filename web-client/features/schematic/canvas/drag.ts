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

export const pointerWithKeys = (
  { clientX, clientY }: Pick<PointerInput, "clientX" | "clientY">,
  { shiftKey, ctrlKey, metaKey, altKey }: Omit<PointerInput, "clientX" | "clientY">,
): PointerInput => ({ clientX, clientY, shiftKey, ctrlKey, metaKey, altKey });

// Locks the pointer to an element, so that a drag goes on past the edge of the screen. Returns a function that ends the lock.
// When the browser refuses, the drag goes on with the normal pointer. `onLost` runs when the user ends the lock, such as with Escape.
export function lockPointer(target: HTMLElement, onLost: () => void): () => void {
  let hasLock = false;
  let isReleased = false;
  const listening = new AbortController();
  const { signal } = listening;
  const isLocked = () => document.pointerLockElement === target;
  const stopListening = () => listening.abort();

  const handleChange = () => {
    if (isLocked()) {
      hasLock = true;
      // The browser may grant the lock after the drag has ended.
      if (isReleased) document.exitPointerLock();
    } else if (hasLock) {
      stopListening();
      if (!isReleased) onLost();
    }
  };
  document.addEventListener("pointerlockchange", handleChange, { signal });
  document.addEventListener("pointerlockerror", stopListening, { signal });
  // Some browsers return no promise and only send the events, and some have no pointer lock.
  Promise.resolve(target.requestPointerLock?.()).catch(stopListening);

  return () => {
    isReleased = true;
    if (isLocked()) document.exitPointerLock();
  };
}

// The first move of a lock may be the jump of the pointer to its locked place. A hand does not move this many pixels in one event.
const LOCK_JUMP_LIMIT = 200;

export function trackDrag(start: PointerInput, { move, drop, cancel }: Required<DragHandlers>): () => void {
  let last = start;
  let held: PointerInput | null = null;
  let hasMovedLocked = false;
  const listening = new AbortController();
  const { signal } = listening;

  const handleMove = (e: MouseEvent) => {
    let { clientX, clientY } = e;
    if (document.pointerLockElement) {
      // A locked pointer stays in place and only reports how far it was moved.
      const distance = Math.hypot(e.movementX, e.movementY);
      const isJump = !hasMovedLocked && distance > LOCK_JUMP_LIMIT;
      hasMovedLocked ||= distance > 0;
      if (isJump) return;
      clientX = last.clientX + e.movementX;
      clientY = last.clientY + e.movementY;
    }
    const next = pointerWithKeys({ clientX, clientY }, e);
    if (held && screenDistance(held, next) > CLICK_TOLERANCE) held = null;
    last = pointerWithKeys(next, held ?? next);
    move(last);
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
  return () => listening.abort();
}
