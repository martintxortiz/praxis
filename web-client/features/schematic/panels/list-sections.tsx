import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, For, Show } from "solid-js";
import { Icon } from "@/components/ui/icon";
import { IconButton } from "@/components/ui/icon-button";
import { AddIcon, ChevronRightIcon, TrashCanIcon } from "@/components/ui/icons";
import { OverflowText } from "@/components/ui/overflow-text";
import { FOCUS_RING, SECTION_HEADER } from "@/components/ui/styles";
import { cn } from "@/lib/cn";
import { toggled } from "@/lib/values";
import { commonValue } from "./fields";

// One item of the list, with the version of it that each selected widget has.
export interface Section<T> {
  readonly items: readonly T[];
  readonly name: string;
  readonly edit: (patch: Partial<T>) => void;
  readonly bind: <K extends keyof T>(key: K) => { readonly values: readonly T[K][]; readonly onChange: (value: T[K]) => void };
  readonly bindEach: <K extends keyof T>(key: K) => { readonly values: readonly T[K][]; readonly onChange: (values: readonly T[K][]) => void };
}

// A list in the properties panel, such as the curves of a chart. Several widgets show the items that all of them have.
export function ListSections<T extends object>(props: {
  heading: string;
  itemName: string;
  values: readonly (readonly T[])[];
  min: number;
  max: number;
  onChange: (values: readonly (readonly T[])[]) => void;
  withNew: (items: readonly T[], widget: number) => readonly T[];
  nameOf: (item: T) => string;
  colorOf?: (item: T) => string;
  isFaded?: (section: Section<T>) => boolean;
  actions?: (section: Section<T>) => JSX.Element;
  children: (section: Section<T>) => JSX.Element;
}) {
  const sections = createMemo(() => {
    const count = Math.min(...props.values.map((items) => items.length));
    return Array.from({ length: Number.isFinite(count) ? count : 0 }, (_, index) => props.values.map((items) => items[index]));
  });
  const [open, setOpen] = createSignal<ReadonlySet<number>>(new Set([0]));

  const add = () => {
    setOpen(new Set([sections().length]));
    props.onChange(props.values.map(props.withNew));
  };
  const remove = (index: number) => {
    props.onChange(props.values.map((items) => items.filter((_, i) => i !== index)));
    setOpen((current) => new Set([...current].flatMap((i) => (i === index ? [] : [i > index ? i - 1 : i]))));
  };
  const patch = (index: number, patchOf: (widget: number) => Partial<T>) =>
    props.onChange(props.values.map((items, widget) => items.map((item, i) => (i === index ? { ...item, ...patchOf(widget) } : item))));

  const sectionOf = (index: number, items: () => readonly T[]): Section<T> => {
    const valuesOf = <K extends keyof T>(key: K) => items().map((item) => item[key]);
    const patchOf = <K extends keyof T>(key: K, value: T[K]) => ({ [key]: value }) as unknown as Partial<T>;
    return {
      get items() {
        return items();
      },
      get name() {
        return commonValue(items().map(props.nameOf)) || `${props.itemName} ${index + 1}`;
      },
      edit: (change) => patch(index, () => change),
      bind: (key) => ({
        get values() {
          return valuesOf(key);
        },
        onChange: (value) => patch(index, () => patchOf(key, value)),
      }),
      bindEach: (key) => ({
        get values() {
          return valuesOf(key);
        },
        onChange: (values) => patch(index, (widget) => patchOf(key, values[widget])),
      }),
    };
  };

  return (
    <>
      <div class={cn(SECTION_HEADER, "mt-2 justify-between bg-surface-section/50 pr-0")}>
        <h3>{props.heading}</h3>
        <IconButton
          icon={AddIcon}
          label={`Add ${props.itemName.toLowerCase()}`}
          disabled={props.values.some((items) => items.length >= props.max)}
          onClick={add}
        />
      </div>
      <For each={sections()} keyed={false}>
        {(items, index) => {
          const section = sectionOf(index, () => items());
          const isOpen = () => open().has(index);
          return (
            <section aria-label={section.name} class="flex flex-col gap-2">
              <div class="flex h-7 items-center rounded-[2px] hover:bg-surface-hover">
                <button
                  type="button"
                  aria-expanded={isOpen() ? "true" : "false"}
                  onClick={() => setOpen((current) => toggled(current, index))}
                  class={cn(
                    FOCUS_RING,
                    "flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-[2px] px-1 text-[13px] text-neutral-200",
                  )}
                >
                  <Icon icon={ChevronRightIcon} class={cn("text-neutral-400", isOpen() && "rotate-90")} />
                  <Show when={props.colorOf}>
                    {(colorOf) => (
                      <span
                        aria-hidden="true"
                        class="h-0.5 w-3 shrink-0 bg-neutral-500"
                        style={{ "background-color": commonValue(items().map(colorOf())) }}
                      />
                    )}
                  </Show>
                  <OverflowText class={cn(props.isFaded?.(section) && "text-neutral-500")}>{section.name}</OverflowText>
                </button>
                {props.actions?.(section)}
                <Show when={sections().length > props.min}>
                  <IconButton icon={TrashCanIcon} label={`Remove ${section.name}`} onClick={() => remove(index)} />
                </Show>
              </div>
              <Show when={isOpen()}>{props.children(section)}</Show>
            </section>
          );
        }}
      </For>
    </>
  );
}
