import { Dialog } from "@kobalte/core/dialog";
import type { JSX } from "@solidjs/web";
import { createEffect, createSignal, onCleanup, Show, type Accessor } from "solid-js";
import { cn } from "@/lib/cn";
import { IconButton } from "./icon-button";
import { CloseIcon } from "./icons";
import { focusedControl } from "./menu";
import { MessageDetails, MessageIcon, MessageText, type Message } from "./message";
import { OverflowText } from "./overflow-text";
import { Spinner } from "./spinner";
import { BUTTON, FADE, FOCUS_RING } from "./styles";

export interface DialogProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
}

interface OpenDialog<T> {
  readonly content: T;
  /** False from the moment it closes, while it is still visible. */
  readonly isOpen: Accessor<boolean>;
  readonly close: () => void;
}

/**
 * For a component that opens one of several dialogs. Each time it opens there is a new object, so a dialog always starts empty,
 * and keeps its text while it fades out. Show it with `<Show when={dialog()} keyed>`.
 */
export function createDialog<T>() {
  const [dialog, setDialog] = createSignal<OpenDialog<T> | null>(null);
  let isLeft = false;
  onCleanup(() => void (isLeft = true));
  const open = (content: T) => {
    dialog()?.close(); // An answer that arrives later must not show up in the new one.
    const [isOpen, setOpen] = createSignal(true);
    setDialog({ content, isOpen: () => isOpen() && !isLeft, close: () => setOpen(false) });
  };
  return [dialog, open] as const;
}

/** The control marked with `data-autofocus` gets the focus first. When the dialog closes, the focus goes back to where it was. */
export function ModalDialog(props: DialogProps & { title: JSX.Element; size?: "sm" | "md"; children: JSX.Element }) {
  let content: HTMLElement | undefined;
  let previous: Element | null = null;
  createEffect(
    () => props.isOpen,
    (isOpen) => {
      if (isOpen) previous = focusedControl();
    },
  );
  const moveFocus = (e: Event, target: Element | null | undefined) => {
    if (!(target instanceof HTMLElement)) return;
    e.preventDefault();
    target.focus();
  };

  return (
    <Dialog open={props.isOpen} onOpenChange={(isOpen) => !isOpen && props.onClose()} preventScroll={false}>
      <Dialog.Portal>
        <Dialog.Overlay class={cn("fixed inset-0 z-40 bg-black/20", FADE)} />
        <Dialog.Content<"div">
          ref={(element) => (content = element)}
          onOpenAutoFocus={(e) => moveFocus(e, content?.querySelector("[data-autofocus]"))}
          onCloseAutoFocus={(e) => moveFocus(e, previous)}
          class={cn(
            "fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-y-auto rounded-[2px] bg-surface-dialog px-3 pt-1.5 pb-3 text-[13px] text-neutral-100 outline-none",
            props.size === "sm" ? "w-112" : "h-132 w-180",
            FADE,
          )}
        >
          <div class="flex h-10 shrink-0 items-center justify-between pl-2">
            <Dialog.Title class="min-w-0 text-[15px] font-normal text-neutral-100">
              <OverflowText>{props.title}</OverflowText>
            </Dialog.Title>
            <IconButton icon={CloseIcon} label="Close" onClick={() => props.onClose()} class="hover:bg-surface-control" />
          </div>
          {props.children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog>
  );
}

/** Everything a toast is about, for when it does not fit in there. */
export const MessageDialog = (props: DialogProps & { message: Message }) => (
  <ModalDialog isOpen={props.isOpen} onClose={props.onClose} title={props.message.title ?? "Details"} size="sm">
    <div class="flex flex-col gap-3 px-2 pt-2 pb-1 leading-5 break-words select-text">
      <p>{props.message.text}</p>
      <Show when={props.message.details}>{(details) => <MessageDetails details={details()} />}</Show>
    </div>
  </ModalDialog>
);

const DialogMessage = (props: { message: Message }) => (
  <div role="alert" class="col-span-2 flex items-start gap-2 px-2 pb-2 leading-5">
    <MessageIcon type={props.message.type} />
    <div class="flex min-w-0 flex-1 flex-col gap-2 break-words">
      <p>
        <MessageText title={props.message.title} text={props.message.text} />
      </p>
      <Show when={props.message.details}>{(details) => <MessageDetails details={details()} />}</Show>
    </div>
  </div>
);

/** The bottom of every dialog that does something: how it went, and the buttons. */
export const DialogFooter = (props: {
  submitLabel: string;
  closeLabel?: string;
  onClose: () => void;
  /** How it went. Text alone is an error. */
  message?: Message | string | null;
  disabled?: boolean;
  pending?: boolean;
  autoFocusSubmit?: boolean;
}) => (
  <div class="grid shrink-0 grid-cols-2 gap-2 pt-4">
    <Show when={props.message}>
      {(message) => {
        const asMessage = (): Message => {
          const current = message();
          return typeof current === "string" ? { type: "error", text: current } : current;
        };
        return <DialogMessage message={asMessage()} />;
      }}
    </Show>
    <button type="button" onClick={() => props.onClose()} class={BUTTON}>
      {props.closeLabel ?? "Cancel"}
    </button>
    <button
      type="submit"
      data-autofocus={props.autoFocusSubmit ? "" : undefined}
      disabled={props.disabled || props.pending}
      aria-busy={props.pending ? "true" : undefined}
      class={cn(
        FOCUS_RING,
        "relative inline-flex h-7 cursor-pointer items-center justify-center rounded-[2px] bg-accent px-3 font-medium text-white enabled:hover:brightness-110 disabled:cursor-not-allowed",
        !props.pending && "disabled:bg-surface-control disabled:text-neutral-500",
      )}
    >
      <span class={cn(props.pending && "invisible")}>{props.submitLabel}</span>
      <Show when={props.pending}>
        <span class="absolute inset-0 flex items-center justify-center">
          <Spinner />
        </span>
      </Show>
    </button>
  </div>
);
