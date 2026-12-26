/** Following the pointer while a mouse button is held, also when it leaves the canvas. */

export interface PointerInput {
  readonly clientX: number;
  readonly clientY: number;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
}

interface DragHandlers {
  /** Called when the pointer moves, or when a modifier key changes what the drag does. */
  move(pointer: PointerInput): void;
  drop(): void;
  cancel?(): void;
}

/** Movement in screen pixels that is not meant as movement, because a hand is never completely still. */
export const CLICK_TOLERANCE = 3;

export const screenDistance = (a: PointerInput, b: PointerInput) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);

/** What a tool does with a drag. Previews, guides and other temporary drawings are cleared by the canvas afterwards. */
export interface Drag extends DragHandlers {
  readonly cursor: string;
  /** Called instead of `drop` when the pointer stayed where it was pressed. `move` and `cancel` are not called then either. */
  click?(): void;
  /** Hides ports and handles that would be in the way. */
  readonly hidesPorts?: boolean;
}

const MODIFIERS = new Set(["Shift", "Control", "Meta", "Alt"]);

export const pointerWithKeys = ({ clientX, clientY }: PointerInput, { shiftKey, ctrlKey, metaKey, altKey }: KeyboardEvent): PointerInput => ({
  clientX,
  clientY,
  shiftKey,
  ctrlKey,
  metaKey,
  altKey,
});

/**
 * Reports pointer moves until the button is released or Escape is pressed. Returns the function that stops it early.
 *
 * People often let go of a modifier key just before the mouse button. So the key keeps working until the pointer moves on,
 * or else what was dragged would jump at the last moment.
 */
export function trackDrag(start: PointerInput, { move, drop, cancel }: Required<DragHandlers>): () => void {
  let last = start;
  /** The pointer with the keys that were held, from the moment that one was let go. */
  let held: PointerInput | null = null;
  const listening = new AbortController();
  const { signal } = listening;
  const handleMove = (e: MouseEvent) => {
    if (held && screenDistance(held, e) > CLICK_TOLERANCE) held = null;
    const { shiftKey, ctrlKey, metaKey, altKey } = held ?? e;
    last = { clientX: e.clientX, clientY: e.clientY, shiftKey, ctrlKey, metaKey, altKey };
    move(last);
  };
  const handleKey = (e: KeyboardEvent) => {
    if (e.type === "keydown" && e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      cancel();
    } else if (MODIFIERS.has(e.key)) {
      if (e.key === "Alt") e.preventDefault(); // Otherwise the browser opens its menu.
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
  window.addEventListener("blur", drop, { signal });
  window.addEventListener("keydown", handleKey, { signal, capture: true });
  window.addEventListener("keyup", handleKey, { signal, capture: true });
  return () => listening.abort();
}
