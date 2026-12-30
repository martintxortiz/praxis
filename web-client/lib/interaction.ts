// One press of the pointer, one visit to a text field, or one visit to a popup marked with this attribute is one interaction.
export const ONE_INTERACTION = { "data-one-interaction": "" };

let count = 0;
let isPressed = false;
let isTyping = false;
let holds = 0;
let popup: Element | null = null;

// Moving within the same popup goes on with the same interaction.
function begin(target: EventTarget | null) {
  const next = target instanceof Element ? target.closest("[data-one-interaction]") : null;
  if (!next || next !== popup) count++;
  popup = next;
}

if (typeof window !== "undefined") {
  const release = () => (isPressed = false);
  window.addEventListener(
    "pointerdown",
    (e) => {
      isPressed = true;
      begin(e.target);
    },
    true,
  );
  window.addEventListener("pointerup", release, true);
  window.addEventListener("pointercancel", release, true);
  window.addEventListener("focusin", (e) => {
    isTyping = e.target instanceof Element && e.target.matches("input[type=text], textarea");
    if (!isPressed) begin(e.target);
  });
  window.addEventListener("focusout", () => (isTyping = false));
}

// Keeps the current interaction open while a drag outlives pointercancel, such as under pointer lock.
export function holdInteraction(): () => void {
  holds++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holds--;
  };
}

export const currentInteraction = (): number | null => (isPressed || isTyping || holds > 0 || popup?.isConnected ? count : null);
