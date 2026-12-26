"use client";

import { useEffect } from "react";
import { PageFrame } from "@/components/page-frame";
import { ErrorMessage } from "@/components/ui/error-message";

/** Takes the place of a page that crashed. The header and the sidebar keep working. */
export default function DashboardError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => console.error(error), [error]);
  return (
    <PageFrame>
      <ErrorMessage text="This page stopped working because of an error" onRetry={retry} />
    </PageFrame>
  );
}
