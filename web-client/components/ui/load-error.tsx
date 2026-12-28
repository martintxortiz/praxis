import { useTransition } from "react";
import { ErrorMessage } from "./error-message";
import { Loading } from "./loading";

/** Takes the place of something that could not be loaded. */
export function LoadError({ what, text = `Couldn’t load ${what}`, onRetry }: { what: string; text?: string; onRetry: () => Promise<unknown> }) {
  const [isLoading, startLoading] = useTransition();
  if (isLoading) return <Loading label={`Loading ${what}`} />;
  return <ErrorMessage text={text} onRetry={() => startLoading(async () => void (await onRetry()))} />;
}
