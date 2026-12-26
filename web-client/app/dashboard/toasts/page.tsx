"use client";

import { notFound } from "next/navigation";
import { PageFrame } from "@/components/page-frame";
import { FOCUS_RING } from "@/components/ui/styles";
import { showToast, type ToastOptions } from "@/components/ui/toast";
import { cn } from "@/lib/cn";

const EXAMPLES: Record<string, ToastOptions> = {
  Info: { type: "info", text: "There are no copied schematic parts to paste." },
  Success: { type: "success", text: "Schematic saved." },
  Warning: { type: "warning", text: "2 items could not be read and were left out." },
  Error: { type: "error", text: "Couldn’t reach the Praxis API." },
  "With action": {
    type: "info",
    text: "Turn on edit mode to paste.",
    action: { label: "Edit and Paste", run: () => showToast({ type: "success", text: "Action pressed." }) },
  },
  "Stays until closed": {
    id: "toast-test",
    type: "error",
    text: "Couldn’t save schematic.",
    stays: true,
    action: { label: "Retry", run: () => showToast({ id: "toast-test", type: "success", text: "Schematic saved." }) },
  },
  "Long text": {
    type: "warning",
    text: "Can’t remove a line while another connection taps into it. Detach or select the branched line too.",
  },
};

/** Shows every kind of toast, to try them out during development. */
export default function ToastTestPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return (
    <PageFrame>
      <div className="m-auto flex w-48 flex-col gap-2">
        {Object.entries(EXAMPLES).map(([name, toast]) => (
          <button
            key={name}
            type="button"
            onClick={() => showToast(toast)}
            className={cn("h-7 cursor-pointer rounded-[2px] bg-surface-raised px-3 text-[13px] text-neutral-200 hover:bg-surface-raised-hover", FOCUS_RING)}
          >
            {name}
          </button>
        ))}
      </div>
    </PageFrame>
  );
}
