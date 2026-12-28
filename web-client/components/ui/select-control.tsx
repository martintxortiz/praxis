import { Popover } from "@kobalte/core/popover";
import { createEffect, createMemo, createSignal, createUniqueId, For, Show, untrack } from "solid-js";
import { createRowsInView } from "@/components/tree/rows-in-view";
import { cn } from "@/lib/cn";
import type { Option } from "./form-controls";
import { Icon } from "./icon";
import { CheckmarkIcon, ChevronDownIcon, SearchIcon } from "./icons";
import { OverflowText } from "./overflow-text";
import { BARE_INPUT, FADE, FOCUS_RING, PANEL_FIELD, POPUP, POPUP_ICON, POPUP_ITEM } from "./styles";
import { rowHeight, rowsHeight } from "./tree-row";

/** Letters typed faster than this look for a label that starts with all of them. */
const TYPING_MS = 500;

interface ListProps<T extends string> {
  /** What it chooses, for screen readers. */
  label: string;
  options: readonly Option<T>[];
  /** Undefined without a value, or when the edited items differ. */
  value: T | undefined;
  /** For lists that can get long. */
  hasSearch?: boolean;
}

/** Drop-down list. */
export function SelectControl<T extends string>(
  props: ListProps<T> & {
    id?: string;
    /** Shown without a value. */
    placeholder?: string;
    disabled?: boolean;
    /** Gets the focus first when its dialog opens. */
    autoFocus?: boolean;
    surface?: string;
    onChange: (value: T) => void;
  },
) {
  const [isOpen, setOpen] = createSignal(false);
  const active = createMemo(() => props.options.find((option) => option.value === props.value));
  return (
    <Popover open={isOpen()} onOpenChange={setOpen} placement="bottom-end" gutter={4} overflowPadding={8}>
      <Popover.Trigger<"button">
        id={props.id}
        role="combobox"
        aria-haspopup="listbox"
        aria-label={props.label}
        data-autofocus={props.autoFocus ? "" : undefined}
        disabled={props.disabled}
        onKeyDown={(e) => {
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
          e.preventDefault();
          setOpen(true);
        }}
        class={cn(
          FOCUS_RING,
          "flex h-7 w-full min-w-0 cursor-pointer items-center justify-between gap-2 px-2 text-[13px] text-neutral-100 disabled:cursor-not-allowed disabled:opacity-60",
          props.surface ?? PANEL_FIELD,
        )}
      >
        <span class="flex min-w-0 items-center gap-2">
          <Show when={active()?.icon}>{(icon) => <Icon icon={icon()} class={active()?.iconClass ?? "text-neutral-400"} />}</Show>
          <OverflowText class={active()?.labelClass}>{active()?.label ?? props.placeholder ?? "Mixed"}</OverflowText>
        </span>
        <Icon icon={ChevronDownIcon} class="text-neutral-400" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          aria-label={props.label}
          class={cn(POPUP, FADE, "z-50 max-h-60", props.hasSearch ? "w-(--kb-popper-anchor-width) min-w-48" : "min-w-(--kb-popper-anchor-width)")}
        >
          <OptionList
            label={props.label}
            options={props.options}
            value={props.value}
            hasSearch={props.hasSearch}
            onChoose={(option) => {
              if (option && option.value !== props.value) props.onChange(option.value);
              setOpen(false);
            }}
          />
        </Popover.Content>
      </Popover.Portal>
    </Popover>
  );
}

/** The open list. The focus stays on the search box, or on the list when there is none, and the arrow keys move the highlight. */
function OptionList<T extends string>(props: ListProps<T> & { onChoose: (option?: Option<T>) => void }) {
  const id = createUniqueId();
  let scroller: HTMLElement | undefined;
  const [query, setQuery] = createSignal("");
  const shown = createMemo(() => {
    const text = query().trim().toLowerCase();
    return props.options.filter(({ label }) => label.toLowerCase().includes(text));
  });
  /** Only the options in view are rendered. They are as high as the rows of the tree. */
  const { scrollRef, first, end } = createRowsInView(() => shown().length);
  const inView = createMemo(() => shown().slice(first(), end()));
  /** Position of the highlighted option. A search starts again at the first one. */
  const [highlighted, setHighlighted] = createSignal(() =>
    query()
      ? 0
      : Math.max(
          0,
          shown().findIndex((option) => option.value === props.value),
        ),
  );

  /** Unlike `scrollIntoView`, this never moves the page, and it also works for an option that is not rendered yet. */
  const reveal = (index: number) => {
    if (!scroller) return;
    const top = index * rowHeight();
    const bottom = top + rowHeight() - 1;
    if (top < scroller.scrollTop) scroller.scrollTop = top;
    else if (bottom > scroller.scrollTop + scroller.clientHeight) scroller.scrollTop = bottom - scroller.clientHeight;
  };
  // Also when the list opens.
  createEffect(
    () => ({ query: query(), first: untrack(highlighted) }),
    ({ first }) => reveal(first),
  );
  const highlight = (index: number) => {
    if (index < 0) return;
    setHighlighted(index);
    reveal(index);
  };

  let typed = "";
  let typedAt = 0;
  const findTyped = (letter: string) => {
    typed = Date.now() - typedAt < TYPING_MS ? typed + letter : letter;
    typedAt = Date.now();
    highlight(shown().findIndex(({ label }) => label.toLowerCase().startsWith(typed)));
  };

  const handleKey = (e: KeyboardEvent) => {
    const last = shown().length - 1;
    const isTyping = props.hasSearch; // These keys belong to the text in the search box.
    if (e.key === "ArrowDown") highlight(Math.min(highlighted() + 1, last));
    else if (e.key === "ArrowUp") highlight(Math.max(highlighted() - 1, 0));
    else if (e.key === "Home" && !isTyping) highlight(0);
    else if (e.key === "End" && !isTyping) highlight(last);
    else if (e.key === "Enter" || (e.key === " " && !isTyping)) props.onChoose(shown()[highlighted()]);
    else if (e.key === "Tab") props.onChoose();
    else if (e.key.length === 1 && !isTyping && !e.ctrlKey && !e.metaKey && !e.altKey) findTyped(e.key.toLowerCase());
    else return;
    e.preventDefault();
  };
  const activeOption = () => (shown().length > 0 ? `${id}-${highlighted()}` : undefined);

  return (
    <>
      <Show when={props.hasSearch}>
        <div class="flex h-7 shrink-0 items-center gap-2 px-2 text-neutral-400">
          <Icon icon={SearchIcon} />
          <input
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls={id}
            aria-activedescendant={activeOption()}
            aria-label={`Search ${props.label.toLowerCase()}`}
            placeholder="Search"
            autocomplete="off"
            spellcheck="false"
            onInput={(e) => setQuery(e.currentTarget.value)}
            onKeyDown={handleKey}
            class={BARE_INPUT}
          />
        </div>
      </Show>
      <Show when={shown().length === 0}>
        <div role="status" class="px-2 py-1 text-neutral-400">
          No matches
        </div>
      </Show>
      <div
        ref={(element) => {
          scroller = element;
          scrollRef(element);
        }}
        tabindex={-1}
        class="relative min-h-0 overflow-x-hidden overflow-y-auto overscroll-contain outline-none"
      >
        <div
          id={id}
          role="listbox"
          aria-label={props.label}
          tabindex={props.hasSearch ? undefined : 0}
          aria-activedescendant={props.hasSearch ? undefined : activeOption()}
          onKeyDown={(e) => !props.hasSearch && handleKey(e)}
          class="flex flex-col gap-px outline-none"
          style={{ height: `calc(${rowsHeight(shown().length)} - 1px)`, "padding-top": rowsHeight(first()) }}
        >
          <For each={inView()}>
            {(option, index) => (
              <div
                id={`${id}-${first() + index()}`}
                role="option"
                aria-selected={option.value === props.value ? "true" : "false"}
                aria-posinset={first() + index() + 1}
                aria-setsize={shown().length}
                data-highlighted={first() + index() === highlighted() ? "" : undefined}
                onPointerMove={() => setHighlighted(first() + index())}
                onClick={() => props.onChoose(option)}
                class={cn(POPUP_ITEM, "shrink-0 justify-between pr-1")}
              >
                <span class="flex min-w-0 items-center gap-2">
                  <Show when={option.icon}>{(icon) => <Icon icon={icon()} class={option.iconClass ?? POPUP_ICON} />}</Show>
                  <OverflowText class={option.labelClass}>{option.label}</OverflowText>
                </span>
                <Show when={option.value === props.value}>
                  <Icon icon={CheckmarkIcon} class="text-neutral-100" />
                </Show>
              </div>
            )}
          </For>
        </div>
      </div>
    </>
  );
}
