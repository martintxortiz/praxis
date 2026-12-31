import type { JSX } from "@solidjs/web";
import { Show } from "solid-js";
import { cn } from "@/lib/cn";
import { Icon } from "./icon";
import { CloseIcon, SearchIcon } from "./icons";
import { CLEAR_BUTTON, INPUT_BOX } from "./styles";

export function SearchHeader(props: {
  label: string;
  query: string;
  onQueryChange: (query: string) => void;
  onEnter?: () => void;
  onArrowDown?: () => void;
  onFocusChange?: (isFocused: boolean) => void;
  children?: JSX.Element;
}) {
  let input: HTMLInputElement | undefined;
  return (
    <div class="flex shrink-0 items-center justify-between gap-0.5 px-1 pt-1 pb-px text-[13px] text-neutral-400">
      <label
        class={cn(
          INPUT_BOX,
          "flex-1 cursor-text gap-2 rounded-[2px] px-1.5 hover:bg-surface-hover hover:text-neutral-200 focus-within:bg-surface-hover focus-within:text-neutral-50",
        )}
      >
        <Icon icon={SearchIcon} />
        <input
          ref={(element) => (input = element)}
          type="text"
          value={props.query}
          onInput={(e) => props.onQueryChange(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") return props.onEnter?.();
            if (e.key === "ArrowDown" && props.onArrowDown) {
              e.preventDefault();
              return props.onArrowDown();
            }
            if (e.key !== "Escape") return;
            props.onQueryChange("");
            e.currentTarget.blur();
          }}
          onFocus={() => props.onFocusChange?.(true)}
          onBlur={() => props.onFocusChange?.(false)}
          placeholder="Search"
          aria-label={props.label}
          class="w-full min-w-0 truncate bg-transparent text-[13px] text-current outline-none placeholder:text-current"
        />
        <Show when={props.query}>
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => {
              props.onQueryChange("");
              input?.focus();
            }}
            class={cn(CLEAR_BUTTON, "-mr-1.5")}
          >
            <Icon icon={CloseIcon} size={12} />
          </button>
        </Show>
      </label>
      <div class="flex shrink-0 items-center gap-0.5 opacity-0 focus-within:opacity-100 group-hover/panel:opacity-100 pointer-coarse:opacity-100">
        {props.children}
      </div>
    </div>
  );
}
