"use client";

import { Dialog } from "@base-ui/react/dialog";
import { Close } from "@carbon/icons-react";
import { CircularDots } from "loading-dev";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { IconButton } from "./icon-button";
import { MessageDetails, MessageIcon, MessageText, type Message } from "./message";
import { OverflowText } from "./overflow-text";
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
            <Dialog.Title className="min-w-0 text-[15px] font-normal text-neutral-100">
              <OverflowText>{title}</OverflowText>
            </Dialog.Title>
            <Dialog.Close render={<IconButton icon={Close} label="Close" className="hover:bg-surface-control" />} />
          </div>
          {children}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** For a component that opens one of several dialogs. `dialog` stays set while it fades out, so that its text does not change. */
export function useDialog<T>() {
  const [dialog, setDialog] = useState<{ readonly content: T; readonly isOpen: boolean; readonly key: number } | null>(null);
  return {
    /** The key is new every time, so that a dialog always starts empty. */
    dialog,
    open: (content: T) => setDialog((previous) => ({ content, isOpen: true, key: (previous?.key ?? 0) + 1 })),
    dialogProps: {
      isOpen: dialog?.isOpen ?? false,
      onOpenChange: (isOpen: boolean) => setDialog((previous) => previous && { ...previous, isOpen }),
    },
  };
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

/** Everything a toast is about, for when it does not fit in there. */
export function MessageDialog({ message, isOpen, onOpenChange }: { message: Message; isOpen: boolean; onOpenChange: (isOpen: boolean) => void }) {
  return (
    <ModalDialog open={isOpen} onOpenChange={onOpenChange} title={message.title ?? "Details"} size="sm">
      <div className="flex flex-col gap-3 px-2 pt-2 pb-1 leading-5 break-words select-text">
        <p>{message.text}</p>
        {message.details && <MessageDetails details={message.details} />}
      </div>
    </ModalDialog>
  );
}

const DialogMessage = ({ message }: { message: Message }) => (
  <div role="alert" className="col-span-2 flex items-start gap-2 px-2 pb-2 leading-5">
    <MessageIcon type={message.type} />
    <div className="flex min-w-0 flex-1 flex-col gap-2 break-words">
      <p>
        <MessageText {...message} />
      </p>
      {message.details && <MessageDetails details={message.details} />}
    </div>
  </div>
);

/** The bottom of every dialog that does something: how it went, and the buttons. */
export function DialogFooter({
  submitLabel,
  closeLabel = "Cancel",
  message,
  disabled,
  pending,
  autoFocusSubmit,
}: {
  submitLabel: string;
  closeLabel?: string;
  /** How it went. Text alone is an error. */
  message?: Message | string | null;
  disabled?: boolean;
  pending?: boolean;
  autoFocusSubmit?: boolean;
}) {
  return (
    <div className="grid shrink-0 grid-cols-2 gap-2 pt-4">
      {message && <DialogMessage message={typeof message === "string" ? { type: "error", text: message } : message} />}
      <Dialog.Close type="button" className={BUTTON}>
        {closeLabel}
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
