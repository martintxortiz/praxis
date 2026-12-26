"use client";

import { Toast } from "@base-ui/react/toast";
import { CheckmarkFilled, Close, ErrorFilled, InformationFilled, WarningAltFilled, type CarbonIconType } from "@carbon/icons-react";
import { CircularDots } from "loading-dev";
import { cn } from "@/lib/cn";
import { IconButton } from "./icon-button";
import { BUTTON, FADE, FOCUS_RING } from "./styles";

/** "loading" stays until it is replaced or closed. */
type ToastType = "info" | "success" | "warning" | "error" | "loading";

export interface ToastOptions {
  readonly type: ToastType;
  readonly text: string;
  /** Button next to the text. The toast closes when it is pressed. */
  readonly action?: { readonly label: string; readonly run: () => void };
  /** Stays until the user closes it, instead of disappearing by itself. */
  readonly stays?: boolean;
  /** Replaces the toast that already has this id. The text unless given, so the same message is never shown twice. */
  readonly id?: string;
}

const STYLES: Record<Exclude<ToastType, "loading">, { readonly icon: CarbonIconType; readonly className: string }> = {
  info: { icon: InformationFilled, className: "text-neutral-400" },
  success: { icon: CheckmarkFilled, className: "text-connected" },
  warning: { icon: WarningAltFilled, className: "text-connecting" },
  error: { icon: ErrorFilled, className: "text-danger" },
};
const DISPLAY_MS = 5000;

const manager = Toast.createToastManager();

/** Shows a short message in the bottom right corner. Can be called from anywhere in the browser. */
export function showToast({ type, text, action, stays, id: givenId }: ToastOptions) {
  // Everything is given each time, because a replaced toast keeps what is left out.
  const id = manager.add({
    id: givenId ?? text,
    type,
    title: text,
    timeout: stays || type === "loading" ? 0 : DISPLAY_MS,
    priority: type === "error" ? "high" : "low",
    actionProps: action && {
      children: action.label,
      onClick: () => {
        manager.close(id);
        action.run();
      },
    },
  });
}

/** Closes a toast that stays, once what it says is no longer true. */
export const closeToast = (id: string) => manager.close(id);

/** The corner where toasts appear, left of the rail. Needed once, in the layout. */
export function Toaster() {
  return (
    <Toast.Provider toastManager={manager}>
      <Toast.Portal>
        <Toast.Viewport className="fixed right-12 bottom-3 z-60 flex w-90 max-w-[calc(100vw-4rem)] flex-col-reverse gap-2 outline-none">
          <ToastList />
        </Toast.Viewport>
      </Toast.Portal>
    </Toast.Provider>
  );
}

function ToastList() {
  const { toasts } = Toast.useToastManager();
  return toasts.map((toast) => {
    const type = toast.type as ToastType;
    return (
      <Toast.Root
        key={toast.id}
        toast={toast}
        swipeDirection="right"
        className={cn(
          "translate-x-(--toast-swipe-movement-x) rounded-[2px] bg-surface-dialog text-[13px] text-neutral-100 shadow-lg shadow-black/40 select-none data-[limited]:hidden",
          FOCUS_RING,
          FADE,
        )}
      >
        <Toast.Content className="flex items-start gap-1 p-1 pl-2.5">
          <ToastIcon type={type} />
          <Toast.Title render={<p />} className="min-w-0 flex-1 py-1 leading-5 font-normal break-words" />
          <Toast.Action className={BUTTON} />
          <Toast.Close render={<IconButton icon={Close} label="Dismiss" className="hover:bg-surface-control" />} />
        </Toast.Content>
      </Toast.Root>
    );
  });
}

function ToastIcon({ type }: { type: ToastType }) {
  const position = "mt-1.5 mr-1 shrink-0";
  if (type === "loading") {
    return (
      <span aria-hidden="true" className={cn(position, "text-neutral-400")}>
        <CircularDots size={16} />
      </span>
    );
  }
  const { icon: Icon, className } = STYLES[type];
  return <Icon size={16} aria-hidden="true" className={cn(position, className)} />;
}
