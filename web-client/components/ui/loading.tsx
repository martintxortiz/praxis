import { CircularDots } from "loading-dev";

/** Fills its container with a centred spinner. */
export function Loading({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className="flex min-h-0 flex-1 items-center justify-center text-neutral-400">
      <CircularDots size={16} />
    </div>
  );
}
