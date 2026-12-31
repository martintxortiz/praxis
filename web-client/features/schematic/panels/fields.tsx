import type { JSX } from "@solidjs/web";
import { createMemo, createUniqueId, flush, onCleanup, Show } from "solid-js";
import { ColorField } from "@/components/ui/color-picker";
import { createDraft } from "@/components/ui/draft";
import { Icon, type IconShape } from "@/components/ui/icon";
import { ChevronLeftIcon, ChevronRightIcon } from "@/components/ui/icons";
import { CheckboxControl, FieldRow, SegmentedControl, type Option } from "@/components/ui/form-controls";
import { BARE_INPUT, FOCUS_RING, INPUT, INPUT_BOX, PANEL_FIELD } from "@/components/ui/styles";
import { cn } from "@/lib/cn";
import { follow } from "@/lib/follow";
import { holdInteraction } from "@/lib/interaction";
import { readTheme, subscribeTheme } from "@/lib/theme";
import { parseNumber } from "@/lib/values";
import { CLICK_TOLERANCE, horizontalEdgeAt, trackDrag } from "../canvas/drag";
import { themeColor } from "../model/style";

interface FieldProps<T> {
  readonly label: string;
  readonly values: readonly T[];
  readonly onChange: (value: T) => void;
}

// Reports a value for each of the values it was given, so that different ones can change together.
interface EachFieldProps<T> {
  readonly label: string;
  readonly values: readonly T[];
  readonly onChange: (values: readonly T[]) => void;
}

export const commonValue = <T,>(values: readonly T[]): T | undefined => (values.every((value) => value === values[0]) ? values[0] : undefined);

export function TextRow(props: EachFieldProps<string> & { placeholder?: string; isLabelField?: boolean }) {
  const id = createUniqueId();
  const value = createMemo(() => commonValue(props.values));
  let valuesBefore: readonly string[] = [];
  return (
    <FieldRow label={props.label} id={id}>
      <input
        id={id}
        data-label-field={props.isLabelField ? "" : undefined}
        type="text"
        autocomplete="off"
        value={value() ?? ""}
        placeholder={value() === undefined ? "Mixed" : props.placeholder}
        onFocus={() => (valuesBefore = props.values)}
        onInput={(e) => {
          const text = e.currentTarget.value;
          props.onChange(props.values.map(() => text));
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") props.onChange(valuesBefore);
          if (e.key === "Escape" || e.key === "Enter") e.currentTarget.blur();
        }}
        class={cn(PANEL_FIELD, INPUT, "h-7")}
      />
    </FieldRow>
  );
}

export function CheckboxRow(props: FieldProps<boolean>) {
  const id = createUniqueId();
  return (
    <FieldRow label={props.label} id={id}>
      <div class="flex h-7 items-center">
        <CheckboxControl id={id} value={commonValue(props.values)} onChange={props.onChange} />
      </div>
    </FieldRow>
  );
}

export const ChoiceRow = <T extends string>(
  props: Omit<FieldProps<T>, "values"> & {
    values: readonly (T | null)[];
    options: readonly Option<T>[];
  },
) => (
  <FieldRow label={props.label}>
    <SegmentedControl label={props.label} options={props.options} value={commonValue(props.values)} onChange={props.onChange} />
  </FieldRow>
);

export function ColorRow(props: {
  label: string;
  values: readonly (string | null)[];
  fallback: string;
  canClear?: boolean;
  emptyText?: string;
  onChange: (values: readonly string[]) => void;
}) {
  const id = createUniqueId();
  const theme = follow(subscribeTheme, readTheme);
  // The field shows the color that the theme draws for the default one.
  const fallback = createMemo(() => (theme(), themeColor(props.fallback, props.fallback)));
  const value = () => {
    const color = commonValue(props.values);
    return color === props.fallback ? fallback() : color;
  };
  let valuesBefore: readonly (string | null)[] = [];
  return (
    <FieldRow label={props.label} id={id}>
      <ColorField
        id={id}
        label={props.label}
        value={value()}
        fallback={fallback()}
        canClear={props.canClear ?? false}
        emptyText={props.emptyText}
        onOpen={() => (valuesBefore = props.values)}
        onChange={(color) => props.onChange(props.values.map(() => (color === fallback() ? props.fallback : color)))}
        onCancel={() => props.onChange(valuesBefore.map((color) => color ?? ""))}
      />
    </FieldRow>
  );
}

// A number that follows the data while its field is empty.
export function AutoNumberRow(props: EachFieldProps<number | null> & { unit?: string }) {
  const id = createUniqueId();
  const value = createMemo(() => commonValue(props.values));
  const { draft, handlers } = createDraft((typed) => {
    const number = typed.trim() === "" ? null : parseNumber(typed);
    if (number !== null || typed.trim() === "") props.onChange(props.values.map(() => number));
  });
  const text = () => draft() ?? `${value() ?? ""}`;
  return (
    <FieldRow label={props.label} id={id}>
      <label for={id} class={cn(PANEL_FIELD, INPUT_BOX, "cursor-text justify-center gap-1 px-2")}>
        <input
          id={id}
          type="text"
          inputmode="decimal"
          autocomplete="off"
          value={text()}
          size={Math.max(4, text().length)}
          placeholder={value() === undefined ? "Mixed" : "auto"}
          {...handlers}
          class={cn(BARE_INPUT, "w-auto! max-w-full text-center font-mono")}
        />
        <Show when={props.unit && text() !== ""}>
          <span aria-hidden="true" class="shrink-0 text-xs text-neutral-400 select-none">
            {props.unit}
          </span>
        </Show>
      </label>
    </FieldRow>
  );
}

const PIXELS_PER_STEP = 2;

interface NumberRowProps extends EachFieldProps<number> {
  readonly unit?: string;
  readonly step?: number;
  readonly fastStep?: number;
  readonly surface?: string;
  // A number that is written in another way, such as a time.
  readonly format?: (value: number) => string;
  readonly parse?: (text: string) => number | null;
  // Where the arrows go when they do not add a step.
  readonly next?: (value: number, direction: 1 | -1) => number;
  readonly lead?: JSX.Element;
  readonly children?: JSX.Element;
}

// A click edits the number. The arrows and a sideways drag on the row change it, and Shift makes both faster.
export function NumberRow(props: NumberRowProps) {
  const id = createUniqueId();
  let input: HTMLInputElement | undefined;
  let isPressed = false;
  let hasDragged = false;
  let stopDrag = () => {};
  onCleanup(() => stopDrag());

  const value = createMemo(() => commonValue(props.values));
  const unit = () => props.unit ?? (props.format ? "" : "px");
  const shown = () => {
    const number = value();
    return number === undefined ? "" : (props.format?.(number) ?? `${number}`);
  };
  const stepFor = (keys: { readonly shiftKey: boolean }) => (keys.shiftKey ? (props.fastStep ?? 4) : (props.step ?? 1));
  const placeholder = () => (value() === undefined ? "Mixed" : "0");
  const setAll = (text: string | null) => {
    const number = (props.parse ?? parseNumber)(text ?? "");
    return number === null ? props.values : props.values.map(() => number);
  };
  const { draft, take, handlers } = createDraft((typed) => props.onChange(setAll(typed)));
  const text = () => draft() ?? shown();

  const move = (direction: 1 | -1, keys: { readonly shiftKey: boolean }) =>
    props.onChange(setAll(take()).map((number) => props.next?.(number, direction) ?? number + direction * stepFor(keys)));

  const handleKey = (e: KeyboardEvent & { readonly currentTarget: HTMLInputElement }) => {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return handlers.onKeyDown(e);
    e.preventDefault();
    move(e.key === "ArrowUp" ? 1 : -1, e);
  };

  const startDrag = (e: PointerEvent & { readonly currentTarget: HTMLElement }) => {
    const isOnButton = e.target instanceof Element && e.target.closest("button, [role=radiogroup]");
    const isTyping = e.target === input && document.activeElement === input;
    hasDragged = false;
    isPressed = e.button === 0 && e.pointerType === "mouse" && !isOnButton && !isTyping;
    if (!isPressed) return;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    flush();
    stopDrag();
    const target = e.currentTarget;
    const releaseInteraction = holdInteraction();
    const valuesBefore = props.values;
    let lastX = e.clientX;
    let steps = 0;
    let change = 0;
    let ownsCursor = false;
    const stop = trackDrag(
      e,
      {
        move(pointer) {
          if (!hasDragged) {
            const distance = pointer.clientX - e.clientX;
            if (Math.abs(distance) <= CLICK_TOLERANCE) return;
            hasDragged = true;
            lastX += Math.sign(distance) * CLICK_TOLERANCE;
            document.documentElement.dataset.cursor = "ew-resize";
            ownsCursor = true;
          }
          steps += (pointer.clientX - lastX) / PIXELS_PER_STEP;
          lastX = pointer.clientX;
          // Only whole steps count, and the rest waits, so that pressing Shift during a drag never makes the number jump.
          change += Math.trunc(steps) * stepFor(pointer);
          steps %= 1;
          props.onChange(valuesBefore.map((number) => number + change));
        },
        drop() {
          stopDrag();
          if (!hasDragged) input?.focus();
        },
        cancel() {
          // Restore values before releasing the interaction so history drops the cancelled drag as a no-op.
          props.onChange(valuesBefore);
          stopDrag();
        },
      },
      {
        lock: {
          target,
          edge: (clientX, deltaX) => (hasDragged ? horizontalEdgeAt(clientX, deltaX, window.innerWidth) : null),
        },
      },
    );
    stopDrag = () => {
      stop();
      if (ownsCursor) {
        delete document.documentElement.dataset.cursor;
        ownsCursor = false;
      }
      releaseInteraction();
    };
  };

  // The arrows only show on the field in use, and their room is always there. The arrow keys do the same.
  const StepButton = (own: { icon: IconShape; label: string; direction: 1 | -1 }) => (
    <button
      type="button"
      tabindex={-1}
      aria-label={`${own.label} ${props.label.toLowerCase()}`}
      onClick={(e) => move(own.direction, e)}
      class={cn(
        FOCUS_RING,
        "invisible flex h-7 w-4 shrink-0 cursor-pointer items-center justify-center text-neutral-400 group-focus-within/number:visible group-hover/number:visible hover:text-neutral-100 pointer-coarse:visible",
      )}
    >
      <Icon icon={own.icon} size={12} />
    </button>
  );

  return (
    <div
      class="cursor-ew-resize"
      onPointerDown={startDrag}
      onMouseDown={(e) => {
        if (isPressed) e.preventDefault();
      }}
      onClick={(e) => {
        if (hasDragged) e.preventDefault();
      }}
    >
      <FieldRow label={props.label} id={id}>
        <div class="flex min-w-0 items-center gap-1">
          {props.lead}
          {/* A label, so that a tap beside the number also edits it. */}
          <label for={id} class={cn(props.surface ?? PANEL_FIELD, INPUT_BOX, "group/number flex-1 cursor-ew-resize")}>
            <StepButton icon={ChevronLeftIcon} label="Decrease" direction={-1} />
            {/* The input is as wide as its text, so that the number and its unit are centered together. */}
            <span class="flex min-w-0 flex-1 items-center justify-center gap-1">
              <input
                ref={(element) => (input = element)}
                id={id}
                type="text"
                role="spinbutton"
                aria-label={props.label}
                aria-valuenow={value()}
                aria-valuetext={value() === undefined ? "Mixed" : `${shown()} ${unit()}`}
                inputmode={props.parse ? "text" : "decimal"}
                autocomplete="off"
                value={text()}
                size={text().length || placeholder().length}
                placeholder={placeholder()}
                {...handlers}
                onKeyDown={handleKey}
                class={cn(BARE_INPUT, "w-auto! max-w-full cursor-ew-resize text-center font-mono placeholder:font-sans focus:cursor-text")}
              />
              <Show when={unit()}>
                <span aria-hidden="true" class="shrink-0 text-xs text-neutral-400 select-none">
                  {unit()}
                </span>
              </Show>
            </span>
            <StepButton icon={ChevronRightIcon} label="Increase" direction={1} />
          </label>
          {props.children}
        </div>
      </FieldRow>
    </div>
  );
}
