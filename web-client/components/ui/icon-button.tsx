import type { ComponentProps } from "@solidjs/web";
import { omit } from "solid-js";
import { cn } from "@/lib/cn";
import { Icon, type IconShape } from "./icon";
import { FOCUS_RING } from "./styles";

type IconButtonProps = Omit<ComponentProps<"button">, "class"> & {
  icon: IconShape;
  label: string;
  /** Set on buttons that switch something on and off. */
  active?: boolean;
  activeClass?: string;
  class?: string;
};

/** Standard 28px icon button, as high as the controls in headers, toolbars, the rail and dialogs. */
export function IconButton(props: IconButtonProps) {
  const others = omit(props, "icon", "label", "active", "activeClass", "class");
  return (
    <button
      type="button"
      title={props.label}
      aria-label={props.label}
      aria-pressed={props.active === undefined ? undefined : `${props.active}`}
      class={cn(
        "flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[2px] disabled:pointer-events-none disabled:opacity-40",
        FOCUS_RING,
        props.active ? (props.activeClass ?? "bg-surface-active text-neutral-100") : "text-neutral-400 hover:bg-surface-hover hover:text-neutral-100",
        props.class,
      )}
      {...others}
    >
      <Icon icon={props.icon} />
    </button>
  );
}
