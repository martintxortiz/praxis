import { createSignal, Show } from "solid-js";
import { ErrorMessage } from "./error-message";
import { Loading } from "./loading";

/** Takes the place of something that could not be loaded. */
export function LoadError(props: { what: string; text?: string; onRetry: () => Promise<unknown> }) {
  const [isLoading, setLoading] = createSignal(false);
  const retry = async () => {
    setLoading(true);
    await props.onRetry();
    setLoading(false);
  };
  return (
    <Show when={isLoading()} fallback={<ErrorMessage text={props.text ?? `Couldn’t load ${props.what}`} onRetry={() => void retry()} />}>
      <Loading label={`Loading ${props.what}`} />
    </Show>
  );
}
