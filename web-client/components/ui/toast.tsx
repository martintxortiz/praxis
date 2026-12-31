import { Portal } from "@solidjs/web";
import { createEffect, createSignal, For, onSettled, Show } from "solid-js";
import { cn } from "@/lib/cn";
import { createDialog, MessageDialog } from "./dialog";
import { IconButton } from "./icon-button";
import { CloseIcon } from "./icons";
import { MessageIcon, MessageText, plainText, type Message } from "./message";
import { BUTTON, FOCUS_RING } from "./styles";

export interface ToastOptions extends Message {
  readonly action?: { readonly label: string; readonly run: () => void };
  readonly stays?: boolean;
  readonly id?: string;
}
type Toast = ToastOptions & { readonly id: string };

const DISPLAY_MS = 5000;
const MAX_VISIBLE = 3;

const [toasts, setToasts] = createSignal<readonly Toast[]>([]);
const timers = new Map<string, ReturnType<typeof setInterval>>();
let isNotificationsRead = () => false;

function scheduleDismiss(toast: Toast) {
  const existing = timers.get(toast.id);
  if (existing !== undefined) {
    clearInterval(existing);
    timers.delete(toast.id);
  }
  if (toast.stays || toast.type === "loading") return;
  timers.set(
    toast.id,
    setInterval(() => {
      if (!isNotificationsRead()) closeToast(toast.id);
    }, DISPLAY_MS),
  );
}

export function showToast(options: ToastOptions) {
  const toast: Toast = { ...options, id: options.id ?? plainText(options) };
  setToasts((current) =>
    current.some(({ id }) => id === toast.id) ? current.map((other) => (other.id === toast.id ? toast : other)) : [...current, toast],
  );
  scheduleDismiss(toast);
}

export const closeToast = (id?: string) => {
  if (id === undefined) {
    for (const timer of timers.values()) clearInterval(timer);
    timers.clear();
    setToasts([]);
    return;
  }
  const timer = timers.get(id);
  if (timer !== undefined) {
    clearInterval(timer);
    timers.delete(id);
  }
  setToasts((current) => current.filter((toast) => toast.id !== id));
};

export const COPY_BLOCKED: ToastOptions = { type: "error", text: "Couldn’t copy, because the browser blocked access to the clipboard." };

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    showToast(COPY_BLOCKED);
    return false;
  }
}

export function Toaster() {
  let region: HTMLElement | undefined;
  const [details, showDetails] = createDialog<Message>();
  const isRead = () => Boolean(region?.matches(":hover, :focus-within")) || !document.hasFocus();
  isNotificationsRead = isRead;
  onSettled(() => {
    const focus = (e: KeyboardEvent) => {
      if (e.key === "F6" && toasts().length > 0) region?.focus();
    };
    window.addEventListener("keydown", focus);
    return () => {
      window.removeEventListener("keydown", focus);
      if (isNotificationsRead === isRead) isNotificationsRead = () => false;
    };
  });

  return (
    <>
      <Portal>
        <section
          ref={(element) => (region = element)}
          data-kb-top-layer=""
          aria-label="Notifications"
          tabindex={-1}
          style={{ bottom: "anchor(--timeline-toggle top, 0px)" }}
          class="fixed right-3 bottom-0 z-60 mb-3 flex w-90 max-w-[calc(100vw-1.5rem)] flex-col gap-2 outline-none"
        >
          <For each={toasts().slice(-MAX_VISIBLE)} keyed={(toast) => toast.id}>
            {(toast) => <ToastItem toast={toast()} onShowDetails={showDetails} />}
          </For>
        </section>
      </Portal>
      <Show when={details()} keyed>
        {(dialog) => <MessageDialog message={dialog.content} isOpen={dialog.isOpen()} onClose={dialog.close} />}
      </Show>
    </>
  );
}

function ToastItem(props: { toast: Toast; onShowDetails: (message: Message) => void }) {
  let text: HTMLElement | undefined;
  const [isCut, setIsCut] = createSignal(false);
  createEffect(
    () => props.toast,
    () => {
      if (text) setIsCut(text.scrollHeight > text.clientHeight);
    },
  );

  return (
    <div
      role={props.toast.type === "error" ? "alert" : "status"}
      tabindex={0}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        closeToast(props.toast.id);
      }}
      class={cn(
        "flex items-start gap-1 rounded-[2px] bg-surface-dialog ring-1 ring-line-strong p-1 pl-2.5 text-[13px] text-neutral-100 shadow-lg shadow-shade select-none",
        FOCUS_RING,
      )}
    >
      <div class="flex min-w-0 flex-1 items-start gap-2 py-1 leading-5">
        <MessageIcon type={props.toast.type} />
        <p ref={(element) => (text = element)} class="line-clamp-4 min-w-0 flex-1 break-words">
          <MessageText title={props.toast.title} text={props.toast.text} />
        </p>
      </div>
      <Show when={isCut() || props.toast.details}>
        <button type="button" onClick={() => props.onShowDetails(props.toast)} class={BUTTON}>
          Details
        </button>
      </Show>
      <Show when={props.toast.action}>
        {(action) => (
          <button
            type="button"
            onClick={() => {
              closeToast(props.toast.id);
              action().run();
            }}
            class={BUTTON}
          >
            {action().label}
          </button>
        )}
      </Show>
      <IconButton icon={CloseIcon} label="Dismiss" onClick={() => closeToast(props.toast.id)} class="hover:bg-surface-control" />
    </div>
  );
}
