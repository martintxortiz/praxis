"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { ErrorMessage } from "./error-message";
import { Loading } from "./loading";

/** Takes the place of something the server could not load. Retry loads the page again. */
export function LoadError({ what, text = `Couldn’t load ${what}` }: { what: string; text?: string }) {
  const router = useRouter();
  const [isLoading, startLoading] = useTransition();
  if (isLoading) return <Loading label={`Loading ${what}`} />;
  return <ErrorMessage text={text} onRetry={() => startLoading(() => router.refresh())} />;
}
