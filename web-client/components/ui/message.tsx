import { For, Show } from "solid-js";
import { cn } from "@/lib/cn";
import { Icon, type IconShape } from "./icon";
import { CheckmarkFilledIcon, ErrorFilledIcon, InformationFilledIcon, WarningAltFilledIcon } from "./icons";
import { Spinner } from "./spinner";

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

const LOOKS: Record<Exclude<Message["type"], "loading">, { readonly icon: IconShape; readonly class: string }> = {
  info: { icon: InformationFilledIcon, class: "text-neutral-400" },
  success: { icon: CheckmarkFilledIcon, class: "text-connected" },
  warning: { icon: WarningAltFilledIcon, class: "text-connecting" },
  error: { icon: ErrorFilledIcon, class: "text-danger" },
};

/** Sits in the middle of the first line. */
export const MessageIcon = (props: { type: Message["type"] }) => (
  <span class="mt-0.5 flex shrink-0 text-neutral-400">
    <Show when={props.type !== "loading" && LOOKS[props.type]} fallback={<Spinner />}>
      {(look) => <Icon icon={look().icon} class={look().class} />}
    </Show>
  </span>
);

/** Only has inline elements, so that it fits in a paragraph. */
export const MessageText = (props: Pick<Message, "title" | "text">) => (
  <>
    <Show when={props.title}>
      <span class="block truncate font-medium">{props.title}</span>
    </Show>
    <span class={cn("block", props.title && "text-neutral-400")}>{props.text}</span>
  </>
);

export const MessageDetails = (props: { details: readonly MessageDetail[] }) => (
  <ul class="flex flex-col gap-2">
    <For each={props.details}>
      {({ names, text }) => (
        <li>
          {names.join(", ")}
          <span class="block text-neutral-400">{text}</span>
        </li>
      )}
    </For>
  </ul>
);

/** The same message without any looks, to tell messages apart. */
export const plainText = ({ title, text, details = [] }: Omit<Message, "type">) =>
  [title, text, ...details.map((detail) => `${detail.names.join(", ")}: ${detail.text}`)].filter(Boolean).join(" ");
