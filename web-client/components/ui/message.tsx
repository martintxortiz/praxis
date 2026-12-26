import { CheckmarkFilled, ErrorFilled, InformationFilled, WarningAltFilled, type CarbonIconType } from "@carbon/icons-react";
import { CircularDots } from "loading-dev";
import { useCallback, useState } from "react";
import { cn } from "@/lib/cn";

/** What the app tells the user, in a toast or at the bottom of a dialog. It looks the same in both. */
export interface Message {
  /** "loading" is only for toasts. */
  readonly type: "info" | "success" | "warning" | "error" | "loading";
  /** What it is about, on a line of its own. */
  readonly title?: string;
  readonly text: string;
  /** What went wrong where, when that is too much for the text. A toast only shows it on request. */
  readonly details?: readonly MessageDetail[];
}

export interface MessageDetail {
  /** Everything that has the same problem, such as devices. */
  readonly names: readonly string[];
  readonly text: string;
}

const LOOKS: Record<Exclude<Message["type"], "loading">, { readonly icon: CarbonIconType; readonly className: string }> = {
  info: { icon: InformationFilled, className: "text-neutral-400" },
  success: { icon: CheckmarkFilled, className: "text-connected" },
  warning: { icon: WarningAltFilled, className: "text-connecting" },
  error: { icon: ErrorFilled, className: "text-danger" },
};

/** Sits in the middle of the first line. */
export function MessageIcon({ type }: Pick<Message, "type">) {
  if (type === "loading") {
    return (
      <span aria-hidden="true" className="mt-0.5 flex shrink-0 text-neutral-400">
        <CircularDots size={16} />
      </span>
    );
  }
  const { icon: Icon, className } = LOOKS[type];
  return <Icon size={16} aria-hidden="true" className={cn("mt-0.5 shrink-0", className)} />;
}

/** Only has inline elements, so that it fits in a paragraph. */
export const MessageText = ({ title, text }: Pick<Message, "title" | "text">) => (
  <>
    {title && <span className="block truncate font-medium">{title}</span>}
    <span className={cn("block", title && "text-neutral-400")}>{text}</span>
  </>
);

export const MessageDetails = ({ details }: { details: readonly MessageDetail[] }) => (
  <ul className="flex flex-col gap-2">
    {details.map(({ names, text }) => (
      <li key={text}>
        {names.join(", ")}
        <span className="block text-neutral-400">{text}</span>
      </li>
    ))}
  </ul>
);

/** The same message without any looks, for screen readers and to tell messages apart. */
export const plainText = ({ title, text, details = [] }: Omit<Message, "type">) =>
  [title, text, ...details.map((detail) => `${detail.names.join(", ")}: ${detail.text}`)].filter(Boolean).join(" ");

/** Whether the text does not fit in its element. Give the element a `key` that changes with the text. */
export function useIsCut() {
  const [isCut, setIsCut] = useState(false);
  const ref = useCallback((element: HTMLElement | null) => {
    if (element) setIsCut(element.scrollHeight > element.clientHeight);
  }, []);
  return [ref, isCut] as const;
}
