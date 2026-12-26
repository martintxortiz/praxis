"use client";

import { Toast } from "@base-ui/react/toast";
import { CheckmarkFilled, Close, ErrorFilled, InformationFilled, WarningAltFilled, type CarbonIconType } from "@carbon/icons-react";
import { cn } from "@/lib/cn";
import { IconButton } from "./icon-button";
import { FADE, FOCUS_RING } from "./styles";

type ToastType = "info" | "success" | "warning" | "error";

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

const STYLES: Record<ToastType, { readonly icon: CarbonIconType; readonly className: string }> = {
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
    timeout: stays ? 0 : DISPLAY_MS,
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
    const { icon: Icon, className } = STYLES[toast.type as ToastType];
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
          <Icon size={16} aria-hidden="true" className={cn("mt-1.5 mr-1 shrink-0", className)} />
          <Toast.Title render={<p />} className="min-w-0 flex-1 py-1 leading-5 font-normal break-words" />
          <Toast.Action
            className={cn("h-7 shrink-0 cursor-pointer rounded-[2px] bg-surface-raised px-2.5 whitespace-nowrap text-neutral-200 hover:bg-surface-raised-hover", FOCUS_RING)}
          />
          <Toast.Close render={<IconButton icon={Close} label="Dismiss" className="hover:bg-surface-control" />} />
        </Toast.Content>
      </Toast.Root>
    );
  });
}
