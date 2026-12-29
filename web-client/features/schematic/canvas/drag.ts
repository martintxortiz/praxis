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

export function trackDrag(start: PointerInput, { move, drop, cancel }: Required<DragHandlers>): () => void {
  let last = start;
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
  window.addEventListener("blur", drop, { signal });
  window.addEventListener("keydown", handleKey, { signal, capture: true });
  window.addEventListener("keyup", handleKey, { signal, capture: true });
  return () => listening.abort();
}
