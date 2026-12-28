import { cn } from "@/lib/cn";

/** A circle of dots that light up one after another. */
export const Spinner = (props: { class?: string }) => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 16 16"
    fill="currentColor"
    aria-hidden="true"
    class={cn("shrink-0 *:animate-dot motion-reduce:*:animate-none motion-reduce:*:opacity-60", props.class)}
  >
    <circle cx="8" cy="1.5" r="1.5" style={{ "animation-delay": "-800ms" }} />
    <circle cx="12.6" cy="3.4" r="1.5" style={{ "animation-delay": "-700ms" }} />
    <circle cx="14.5" cy="8" r="1.5" style={{ "animation-delay": "-600ms" }} />
    <circle cx="12.6" cy="12.6" r="1.5" style={{ "animation-delay": "-500ms" }} />
    <circle cx="8" cy="14.5" r="1.5" style={{ "animation-delay": "-400ms" }} />
    <circle cx="3.4" cy="12.6" r="1.5" style={{ "animation-delay": "-300ms" }} />
    <circle cx="1.5" cy="8" r="1.5" style={{ "animation-delay": "-200ms" }} />
    <circle cx="3.4" cy="3.4" r="1.5" style={{ "animation-delay": "-100ms" }} />
  </svg>
);
