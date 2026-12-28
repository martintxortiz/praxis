import { Spinner } from "./spinner";

/** Fills its container with a centred spinner. */
export const Loading = (props: { label: string }) => (
  <div role="status" aria-label={props.label} class="flex min-h-0 flex-1 items-center justify-center text-neutral-400">
    <Spinner />
  </div>
);
