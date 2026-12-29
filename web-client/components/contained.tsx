import type { JSX } from "@solidjs/web";
import { createSignal, Errored, Show } from "solid-js";
import { PageFrame } from "@/components/page-frame";
import { ErrorMessage } from "@/components/ui/status";

export function Contained(props: { fallback: (retry: () => void) => JSX.Element; children: JSX.Element }) {
  const [attempt, setAttempt] = createSignal(1);
  return (
    <Show when={attempt()} keyed>
      <Errored
        fallback={(error) => {
          console.error(error());
          return props.fallback(() => setAttempt((count) => count + 1));
        }}
      >
        {props.children}
      </Errored>
    </Show>
  );
}

export const ContainedPage = (props: { children: JSX.Element }) => (
  <Contained
    fallback={(retry) => (
      <PageFrame>
        <ErrorMessage text="This page stopped working because of an error" onRetry={retry} />
      </PageFrame>
    )}
  >
    {props.children}
  </Contained>
);
