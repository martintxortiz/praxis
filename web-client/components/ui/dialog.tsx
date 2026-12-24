"use client";

import { Dialog } from "@base-ui/react/dialog";
import { Close, ErrorFilled } from "@carbon/icons-react";
import { CircularDots } from "loading-dev";
import type { ReactNode } from "react";
import { IconButton } from "@/components/ui/icon-button";
import { cn } from "@/lib/cn";
import { FOCUS_RING, POPUP_MOTION } from "@/lib/ui";

const BUTTON_CLASS = cn(
  "inline-flex h-7 w-full cursor-pointer items-center justify-center rounded-[2px] px-3",
  FOCUS_RING,
);

export function ModalDialog({
  open,
  onOpenChange,
  title,
  size = "md",
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  size?: "sm" | "md";
  children: ReactNode;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop
          className={cn("fixed inset-0 z-40 bg-black/20", POPUP_MOTION)}
        />
        <Dialog.Popup
          className={cn(
            "fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-y-auto rounded-[2px] bg-surface-dialog px-3 pt-1.5 pb-3 text-[13px] text-neutral-100",
            size === "sm" ? "w-112" : "h-132 w-180",
            POPUP_MOTION,
          )}
        >
          <div className="flex h-10 shrink-0 items-center justify-between pl-2">
            <Dialog.Title className="truncate text-[15px] font-normal text-neutral-100">
              {title}
            </Dialog.Title>
            <Dialog.Close
              render={
                <IconButton
                  icon={Close}
                  label="Close"
                  className="hover:bg-surface-control"
                />
              }
            />
          </div>
          {children}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function DialogError({ message }: { message: string | null | undefined }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="flex shrink-0 items-center gap-2 text-[13px] text-danger"
    >
      <ErrorFilled size={16} className="shrink-0" />
      <span>{message}</span>
    </div>
  );
}

export function DialogFooter({
  submitLabel,
  disabled,
  pending,
  autoFocusSubmit,
}: {
  submitLabel: string;
  disabled?: boolean;
  pending?: boolean;
  autoFocusSubmit?: boolean;
}) {
  return (
    <div className="grid shrink-0 grid-cols-2 gap-2 pt-4">
      <Dialog.Close
        type="button"
        className={cn(
          BUTTON_CLASS,
          "bg-surface-raised text-neutral-200 hover:bg-surface-raised-hover",
        )}
      >
        Cancel
      </Dialog.Close>
      <button
        type="submit"
        autoFocus={autoFocusSubmit}
        disabled={disabled || pending}
        className={cn(
          BUTTON_CLASS,
          "relative bg-accent font-medium text-white enabled:hover:brightness-110 disabled:cursor-not-allowed",
          !pending && "disabled:bg-surface-control disabled:text-neutral-500",
        )}
      >
        <span className={cn(pending && "invisible")}>{submitLabel}</span>
        {pending && (
          <span className="absolute inset-0 flex items-center justify-center">
            <CircularDots size={16} />
          </span>
        )}
      </button>
    </div>
  );
}
