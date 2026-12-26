"use client";

import { Dialog } from "@base-ui/react/dialog";
import { Close, ErrorFilled } from "@carbon/icons-react";
import { CircularDots } from "loading-dev";
import { useEffect, useRef, type ReactNode } from "react";
import { IconButton } from "./icon-button";
import { cn } from "@/lib/cn";
import { BUTTON, FADE, FOCUS_RING } from "./styles";

/**
 * The control marked with `data-autofocus` gets the focus first. Do not use React's `autoFocus`: it moves the focus too early,
 * and then it cannot go back to where it was when the dialog closes.
 */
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
  const popupRef = useRef<HTMLDivElement>(null);
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className={cn("fixed inset-0 z-40 bg-black/20", FADE)} />
        <Dialog.Popup
          ref={popupRef}
          initialFocus={() => popupRef.current?.querySelector<HTMLElement>("[data-autofocus]") ?? true}
          className={cn(
            "fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-y-auto rounded-[2px] bg-surface-dialog px-3 pt-1.5 pb-3 text-[13px] text-neutral-100",
            size === "sm" ? "w-112" : "h-132 w-180",
            FADE,
          )}
        >
          <div className="flex h-10 shrink-0 items-center justify-between pl-2">
            <Dialog.Title className="truncate text-[15px] font-normal text-neutral-100">{title}</Dialog.Title>
            <Dialog.Close render={<IconButton icon={Close} label="Close" className="hover:bg-surface-control" />} />
          </div>
          {children}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Whether the dialog is still open, to read after waiting for an answer. What arrives after it was closed needs a toast instead. */
export function useIsOpenRef(isOpen: boolean) {
  const ref = useRef(isOpen);
  useEffect(() => {
    ref.current = isOpen;
    return () => {
      ref.current = false;
    };
  }, [isOpen]);
  return ref;
}

export function DialogError({ message }: { message: string | null | undefined }) {
  if (!message) return null;
  return (
    <div role="alert" className="flex shrink-0 items-center gap-2 text-[13px] text-danger">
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
      <Dialog.Close type="button" className={BUTTON}>
        Cancel
      </Dialog.Close>
      <button
        type="submit"
        data-autofocus={autoFocusSubmit || undefined}
        disabled={disabled || pending}
        aria-busy={pending}
        className={cn(
          FOCUS_RING,
          "relative inline-flex h-7 cursor-pointer items-center justify-center rounded-[2px] bg-accent px-3 font-medium text-white enabled:hover:brightness-110 disabled:cursor-not-allowed",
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
