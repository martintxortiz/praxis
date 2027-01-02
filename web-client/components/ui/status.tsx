import { createSignal, Show } from "solid-js";
import { cn } from "@/lib/cn";
import { Icon } from "./icon";
import { ErrorFilledIcon, RenewIcon } from "./icons";
import { Spinner } from "./spinner";
import { BUTTON } from "./styles";

export const LoadingState = (props: { label: string }) => (
  <div role="status" aria-label={props.label} class="flex min-h-0 flex-1 items-center justify-center text-neutral-400">
    <Spinner />
  </div>
);

export const ErrorMessage = (props: { text: string; onRetry?: () => void; isHeading?: boolean }) => (
  <div role="alert" class="flex flex-1 flex-col items-center justify-center gap-3 px-4 text-center">
    <div class={cn("flex size-8 items-center justify-center rounded-[2px]", props.onRetry ? "bg-danger text-surface" : "bg-surface-raised text-neutral-50")}>
      <Icon icon={ErrorFilledIcon} />
    </div>
    <Show when={props.isHeading} fallback={<p class="text-[13px] font-medium text-neutral-200">{props.text}</p>}>
      <h1 class="text-[13px] font-medium text-neutral-200">{props.text}</h1>
    </Show>
    <Show when={props.onRetry}>
      <button type="button" onClick={() => props.onRetry?.()} class={cn(BUTTON, "gap-1.5")}>
        <Icon icon={RenewIcon} />
        Retry
      </button>
    </Show>
  </div>
);

export function LoadError(props: { what: string; text?: string; onRetry: () => Promise<unknown> }) {
  const [isLoading, setLoading] = createSignal(false);
  const retry = async () => {
    setLoading(true);
    try {
      await props.onRetry();
    } finally {
      setLoading(false);
    }
  };
  return (
    <Show when={isLoading()} fallback={<ErrorMessage text={props.text ?? `Couldn’t load ${props.what}`} onRetry={() => void retry()} />}>
      <LoadingState label={`Loading ${props.what}`} />
    </Show>
  );
}
