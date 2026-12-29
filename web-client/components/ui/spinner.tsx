import { cn } from "@/lib/cn";

export const Spinner = (props: { class?: string }) => (
  <svg
    width="16"
    height="16"
    viewBox="0 0 16 16"
    fill="currentColor"
    aria-hidden="true"
    class={cn("shrink-0 animate-spinner motion-reduce:animate-none motion-reduce:*:opacity-60", props.class)}
  >
    <circle cx="8" cy="1.5" r="1.5" opacity="1" />
    <circle cx="12.6" cy="3.4" r="1.5" opacity="0.88" />
    <circle cx="14.5" cy="8" r="1.5" opacity="0.76" />
    <circle cx="12.6" cy="12.6" r="1.5" opacity="0.64" />
    <circle cx="8" cy="14.5" r="1.5" opacity="0.52" />
    <circle cx="3.4" cy="12.6" r="1.5" opacity="0.4" />
    <circle cx="1.5" cy="8" r="1.5" opacity="0.28" />
    <circle cx="3.4" cy="3.4" r="1.5" opacity="0.2" />
  </svg>
);
