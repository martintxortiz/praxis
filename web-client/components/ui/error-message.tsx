import { Show } from "solid-js";
import { cn } from "@/lib/cn";
import { Icon } from "./icon";
import { ErrorFilledIcon, RenewIcon } from "./icons";
import { BUTTON } from "./styles";

/**
 * Takes the place of something that could not be shown. With `onRetry` it is a failure: a red icon, and a button to try again.
 * Without it nothing is broken, such as when a page does not exist, and the icon is grey.
 */
export const ErrorMessage = (props: { text: string; onRetry?: () => void }) => (
  <div role="alert" class="flex flex-1 flex-col items-center justify-center gap-3 px-4 text-center">
    <div class={cn("flex size-8 items-center justify-center rounded-[2px] text-white", props.onRetry ? "bg-danger" : "bg-surface-raised")}>
      <Icon icon={ErrorFilledIcon} />
    </div>
    <p class="text-[13px] font-medium text-neutral-200">{props.text}</p>
    <Show when={props.onRetry}>
      <button type="button" onClick={() => props.onRetry?.()} class={cn(BUTTON, "gap-1.5")}>
        <Icon icon={RenewIcon} />
        Retry
      </button>
    </Show>
  </div>
);
