"use client";

import { Toast } from "@base-ui/react/toast";
import { Close } from "@carbon/icons-react";
import { useState } from "react";
import { cn } from "@/lib/cn";
import { MessageDialog } from "./dialog";
import { IconButton } from "./icon-button";
import { MessageIcon, MessageText, plainText, useIsCut, type Message } from "./message";
import { BUTTON, FADE, FOCUS_RING } from "./styles";

/** One of type "loading" stays until it is replaced or closed. */
export interface ToastOptions extends Message {
  /** Button next to the text. The toast closes when it is pressed. */
  readonly action?: { readonly label: string; readonly run: () => void };
  /** Stays until the user closes it, instead of disappearing by itself. */
  readonly stays?: boolean;
  /** Replaces the toast that already has this id. The text unless given, so the same message is never shown twice. */
  readonly id?: string;
}

const DISPLAY_MS = 5000;

const manager = Toast.createToastManager<Message>();

/** Shows a short message at the bottom right. Can be called from anywhere in the browser. */
export function showToast({ action, stays, id: givenId, ...message }: ToastOptions) {
  const { type } = message;
  const title = plainText(message);
  // Everything is given each time, because a replaced toast keeps what is left out.
  const id = manager.add({
    id: givenId ?? title,
    title, // What screen readers say.
    data: message,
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

/** Closes a toast that stays, once what it says is no longer true. Without an id it closes all of them. */
export const closeToast = (id?: string) => manager.close(id);

/** The bottom right area where toasts appear. Needed once, in the layout. */
export function Toaster() {
  /** Not part of the toast, which may disappear while the user is still reading. */
  const [details, setDetails] = useState<{ readonly message: Message; readonly isOpen: boolean } | null>(null);
  return (
    <Toast.Provider toastManager={manager}>
      <Toast.Portal>
        <Toast.Viewport className="fixed right-3 bottom-3 z-60 flex w-90 max-w-[calc(100vw-1.5rem)] flex-col-reverse gap-2 outline-none">
          <ToastList onShowDetails={(message) => setDetails({ message, isOpen: true })} />
        </Toast.Viewport>
      </Toast.Portal>
      {details && <MessageDialog {...details} onOpenChange={(isOpen) => setDetails({ ...details, isOpen })} />}
    </Toast.Provider>
  );
}

function ToastList({ onShowDetails }: { onShowDetails: (message: Message) => void }) {
  const { toasts } = Toast.useToastManager<Message>();
  return toasts.map((toast) => (
    <Toast.Root
      key={toast.id}
      toast={toast}
      swipeDirection={["down", "right"]}
      className={cn(
        "translate-x-(--toast-swipe-movement-x) translate-y-(--toast-swipe-movement-y) rounded-[2px] bg-surface-dialog text-[13px] text-neutral-100 shadow-lg shadow-black/40 select-none data-[limited]:hidden",
        FOCUS_RING,
        FADE,
      )}
    >
      <Toast.Content className="flex items-start gap-1 p-1 pl-2.5">
        {toast.data && <ToastMessage message={toast.data} onShowDetails={onShowDetails} />}
        <Toast.Action className={BUTTON} />
        <Toast.Close render={<IconButton icon={Close} label="Dismiss" className="hover:bg-surface-control" />} />
      </Toast.Content>
    </Toast.Root>
  ));
}

function ToastMessage({ message, onShowDetails }: { message: Message; onShowDetails: (message: Message) => void }) {
  const [textRef, isCut] = useIsCut();
  return (
    <>
      <div className="flex min-w-0 flex-1 items-start gap-2 py-1 leading-5">
        <MessageIcon type={message.type} />
        <Toast.Title key={plainText(message)} ref={textRef} render={<p />} className="line-clamp-4 min-w-0 flex-1 font-normal break-words">
          <MessageText {...message} />
        </Toast.Title>
      </div>
      {(isCut || message.details) && (
        <button type="button" onClick={() => onShowDetails(message)} className={BUTTON}>
          Details
        </button>
      )}
    </>
  );
}
