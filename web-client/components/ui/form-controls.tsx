import type { JSX } from "@solidjs/web";
import { createUniqueId, For, Show } from "solid-js";
import { cn } from "@/lib/cn";
import { Icon, type IconShape } from "./icon";
import { CheckmarkIcon, SubtractIcon } from "./icons";
import { OverflowText } from "./overflow-text";
import { PANEL_FIELD } from "./styles";

/**
 * Controls for one value. When several items are edited together and their values differ, `value` is undefined
 * and the control shows "Mixed".
 */

export interface Option<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly icon?: IconShape;
  /** Replaces the default muted icon color. */
  readonly iconClass?: string;
  /** Extra styling on the label text, such as bold or a color. */
  readonly labelClass?: string;
  /** Shown on a segment without an icon, where the label may not fit. */
  readonly shortLabel?: string;
}

/** A label with its control. `id` is that of the control, so that clicking the label works too. */
export const FieldRow = (props: { label: string; id?: string; isRequired?: boolean; class?: string; children: JSX.Element }) => (
  <div class={cn("grid grid-cols-[max(6rem,30%)_minmax(0,1fr)] items-start gap-2 pl-2 text-[13px]", props.class)}>
    <label for={props.id} class="flex h-7 min-w-0 items-center justify-between text-neutral-300">
      <OverflowText>{props.label}</OverflowText>
      <Show when={props.isRequired}>
        <span aria-hidden="true" class="text-accent">
          *
        </span>
      </Show>
    </label>
    {props.children}
  </div>
);

/** Choice between a few options that are all visible. The arrow keys move between them. */
export function SegmentedControl<T extends string>(props: {
  label: string;
  options: readonly Option<T>[];
  value: T | null | undefined;
  onChange: (value: T) => void;
}) {
  const name = createUniqueId();
  return (
    <div role="radiogroup" aria-label={props.label} class="flex h-7 w-full min-w-0 rounded-[2px] bg-surface-hover">
      <For each={props.options}>
        {(option) => (
          <label
            title={option.label}
            class="relative flex min-w-0 flex-1 cursor-pointer items-center justify-center rounded-[2px] px-0.5 text-neutral-400 transition-colors select-none hover:bg-surface-active hover:text-neutral-100 has-checked:bg-surface-raised has-checked:text-white has-focus-visible:outline-1 has-focus-visible:outline-accent"
          >
            <input
              type="radio"
              name={name}
              aria-label={option.label}
              checked={option.value === props.value}
              onChange={() => props.onChange(option.value)}
              class="sr-only"
            />
            <Show
              when={option.icon}
              fallback={
                <span class="truncate font-mono text-[11px] leading-none font-medium tracking-tight">{option.shortLabel ?? option.label}</span>
              }
            >
              {(icon) => <Icon icon={icon()} />}
            </Show>
          </label>
        )}
      </For>
    </div>
  );
}

export const CheckboxControl = (props: { id?: string; value: boolean | undefined; surface?: string; onChange: (value: boolean) => void }) => (
  <span
    class={cn(
      "relative flex size-4 shrink-0 items-center justify-center text-white has-checked:bg-accent has-checked:hover:bg-accent has-indeterminate:bg-accent has-indeterminate:hover:bg-accent has-focus-visible:outline-1 has-focus-visible:outline-accent",
      props.surface ?? PANEL_FIELD,
    )}
  >
    <Show when={props.value !== false}>
      <Icon icon={props.value ? CheckmarkIcon : SubtractIcon} size={12} />
    </Show>
    {/* Invisible, and 28px in size, as high as the other controls. */}
    <input
      type="checkbox"
      id={props.id}
      checked={props.value ?? false}
      prop:indeterminate={props.value === undefined}
      onChange={(e) => props.onChange(e.currentTarget.checked)}
      class="absolute -inset-1.5 size-7 cursor-pointer opacity-0"
    />
  </span>
);
