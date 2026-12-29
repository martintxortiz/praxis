import { createSignal } from "solid-js";

type FieldEvent<E extends Event> = E & { readonly currentTarget: HTMLInputElement };

// Typed text counts once it is confirmed. Enter and leaving the field confirm it, Escape drops it.
export function createDraft(save: (text: string) => void) {
  const [draft, setDraft] = createSignal<string | null>(null);
  // A signal changes after the event, so the handlers read the text from here.
  let typed: string | null = null;
  const type = (text: string | null) => {
    typed = text;
    setDraft(text);
  };
  const take = () => {
    const text = typed;
    type(null);
    return text;
  };
  return {
    draft,
    // Returns the unconfirmed text and leaves none behind.
    take,
    handlers: {
      onInput: (e: FieldEvent<InputEvent>) => type(e.currentTarget.value),
      onFocus: (e: FieldEvent<FocusEvent>) => e.currentTarget.select(),
      onBlur() {
        const text = take();
        if (text !== null) save(text);
      },
      onKeyDown(e: FieldEvent<KeyboardEvent>) {
        if (e.key === "Escape") type(null);
        if (e.key === "Escape" || e.key === "Enter") e.currentTarget.blur();
      },
    },
  };
}
