"use client";

import { useEffect } from "react";
import { ErrorMessage } from "@/components/ui/error-message";

/** Takes the place of the whole dashboard when something around the pages crashed, such as the header, the sidebar or the event bar. */
export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => console.error(error), [error]);
  return (
    <main className="flex h-screen">
      <ErrorMessage text="Praxis stopped working because of an error" onRetry={retry} />
    </main>
  );
}
