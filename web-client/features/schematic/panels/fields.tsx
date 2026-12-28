import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, createUniqueId } from "solid-js";
import { ColorField } from "@/components/ui/color-picker";
import { CheckboxControl, FieldRow, SegmentedControl, type Option } from "@/components/ui/form-controls";
import { BARE_INPUT, INPUT, INPUT_BOX, PANEL_FIELD } from "@/components/ui/styles";
import { cn } from "@/lib/cn";

/** Rows of the properties panel. Each edits one property of everything that is selected. */

interface FieldProps<T> {
  readonly label: string;
  /** The value of every selected item that has the property. */
  readonly values: readonly T[];
  readonly onChange: (value: T) => void;
}

/** The value they all have, or undefined when they differ. */
export const commonValue = <T,>(values: readonly T[]): T | undefined => (values.every((value) => value === values[0]) ? values[0] : undefined);

export function TextRow(props: FieldProps<string> & { placeholder?: string }) {
  const id = createUniqueId();
  const value = createMemo(() => commonValue(props.values));
  return (
    <FieldRow label={props.label} id={id}>
      <input
        id={id}
        type="text"
        autocomplete="off"
        value={value() ?? ""}
        placeholder={value() === undefined ? "Mixed" : props.placeholder}
        onInput={(e) => props.onChange(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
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
    /** Null for items that match none of the options. */
    values: readonly (T | null)[];
    options: readonly Option<T>[];
  },
) => (
  <FieldRow label={props.label}>
    <SegmentedControl label={props.label} options={props.options} value={commonValue(props.values)} onChange={props.onChange} />
  </FieldRow>
);

export function ColorRow(
  props: Omit<FieldProps<string | null>, "onChange"> & { fallback: string; canClear?: boolean; onChange: (value: string) => void },
) {
  const id = createUniqueId();
  return (
    <FieldRow label={props.label} id={id}>
      <ColorField
        id={id}
        label={props.label}
        value={commonValue(props.values)}
        fallback={props.fallback}
        canClear={props.canClear ?? false}
        onChange={props.onChange}
      />
    </FieldRow>
  );
}

/** Arrow keys change the number by `step`, or by `fastStep` with Shift. Out-of-range numbers are corrected by the property itself. */
export function NumberRow(props: FieldProps<number> & { unit?: string; step?: number; fastStep?: number; children?: JSX.Element }) {
  const id = createUniqueId();
  /** What is being typed, which is not always a valid number. */
  const [draft, setDraft] = createSignal<string | null>(null);
  const value = createMemo(() => commonValue(props.values));
  const unit = () => props.unit ?? "px";

  const handleKey = (e: KeyboardEvent & { readonly currentTarget: HTMLInputElement }) => {
    if (e.key === "Enter" || e.key === "Escape") return e.currentTarget.blur();
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    const change = e.shiftKey ? (props.fastStep ?? 4) : (props.step ?? 1);
    const typed = draft()?.trim() ? Number(draft()) : NaN;
    setDraft(null);
    props.onChange((Number.isFinite(typed) ? typed : props.values[0]) + (e.key === "ArrowUp" ? change : -change));
  };

  return (
    <FieldRow label={props.label} id={id}>
      <div class="flex min-w-0 items-center gap-1">
        <div class={cn(PANEL_FIELD, INPUT_BOX, "flex-1 gap-1.5 px-2")}>
          <input
            id={id}
            type="text"
            role="spinbutton"
            aria-valuenow={value()}
            aria-valuetext={value() === undefined ? "Mixed" : `${value()} ${unit()}`}
            inputmode="decimal"
            autocomplete="off"
            value={draft() ?? value() ?? ""}
            placeholder={value() === undefined ? "Mixed" : "0"}
            onInput={(e) => {
              const text = e.currentTarget.value;
              setDraft(text);
              if (text.trim() && Number.isFinite(Number(text))) props.onChange(Number(text));
            }}
            onFocus={(e) => e.currentTarget.select()}
            onBlur={() => setDraft(null)}
            onKeyDown={handleKey}
            class={cn(BARE_INPUT, "font-mono placeholder:font-sans")}
          />
          <span aria-hidden="true" class="shrink-0 text-xs text-neutral-400 select-none">
            {unit()}
          </span>
        </div>
        {props.children}
      </div>
    </FieldRow>
  );
}
