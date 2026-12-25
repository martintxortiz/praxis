"use client";

import { useId, useState, type ReactNode } from "react";
import { ColorField } from "@/components/ui/color-picker";
import { CheckboxControl, SegmentedControl, type Option } from "@/components/ui/form-controls";
import { FOCUS_RING, PANEL_FIELD } from "@/components/ui/styles";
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

export function Row({ label, id, children }: { label: string; id?: string; children: ReactNode }) {
  const Label = id ? "label" : "span";
  return (
    <div className="grid grid-cols-[max(6rem,30%)_minmax(0,1fr)] items-start gap-2 pl-2 text-[13px]">
      <Label htmlFor={id} className="flex h-7 items-center truncate text-neutral-300">
        {label}
      </Label>
      {children}
    </div>
  );
}

export function TextRow({ label, values, placeholder, onChange }: FieldProps<string> & { placeholder?: string }) {
  const id = useId();
  const value = commonValue(values);
  return (
    <Row label={label} id={id}>
      <input
        id={id}
        type="text"
        value={value ?? ""}
        placeholder={value === undefined ? "Mixed" : placeholder}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
        }}
        className={cn(PANEL_FIELD, FOCUS_RING, "h-7 w-full min-w-0 px-2 text-[13px] text-neutral-100 placeholder:text-neutral-500")}
      />
    </Row>
  );
}

export function CheckboxRow({ label, values, onChange }: FieldProps<boolean>) {
  const id = useId();
  return (
    <Row label={label} id={id}>
      <div className="flex h-7 items-center">
        <CheckboxControl id={id} value={commonValue(values)} onChange={onChange} />
      </div>
    </Row>
  );
}

export function ChoiceRow<T extends string>({
  label,
  values,
  options,
  onChange,
}: Omit<FieldProps<T>, "values"> & {
  /** Null for items that match none of the options. */
  values: readonly (T | null)[];
  options: readonly Option<T>[];
}) {
  return (
    <Row label={label}>
      <SegmentedControl label={label} options={options} value={commonValue(values)} onChange={onChange} />
    </Row>
  );
}

export function ColorRow({
  label,
  values,
  fallback,
  canClear = false,
  onChange,
}: Omit<FieldProps<string | null>, "onChange"> & { fallback: string; canClear?: boolean; onChange: (value: string) => void }) {
  const id = useId();
  return (
    <Row label={label} id={id}>
      <ColorField id={id} label={label} value={commonValue(values)} fallback={fallback} canClear={canClear} onChange={onChange} />
    </Row>
  );
}

/** Arrow keys change the number by `step`, or by `fastStep` with Shift. Out-of-range numbers are corrected by the property itself. */
export function NumberRow({
  label,
  values,
  unit = "px",
  step = 1,
  fastStep = 4,
  children,
  onChange,
}: FieldProps<number> & { unit?: string; step?: number; fastStep?: number; children?: ReactNode }) {
  const id = useId();
  /** What is being typed, which is not always a valid number. */
  const [draft, setDraft] = useState<string | null>(null);
  const value = commonValue(values);
  const typed = draft?.trim() ? Number(draft) : NaN;

  return (
    <Row label={label} id={id}>
      <div className="flex min-w-0 items-center gap-1">
        <div className={cn(PANEL_FIELD, "flex h-7 min-w-0 flex-1 items-center gap-1.5 px-2 focus-within:outline-1 focus-within:outline-neutral-400")}>
          <input
            id={id}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            value={draft ?? value ?? ""}
            placeholder={value === undefined ? "Mixed" : "0"}
            onChange={(e) => {
              const text = e.target.value;
              setDraft(text);
              if (text.trim() && Number.isFinite(Number(text))) onChange(Number(text));
            }}
            onFocus={(e) => e.currentTarget.select()}
            onBlur={() => setDraft(null)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === "Escape") return e.currentTarget.blur();
              if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
              e.preventDefault();
              const change = e.shiftKey ? fastStep : step;
              setDraft(null);
              onChange((Number.isFinite(typed) ? typed : values[0]) + (e.key === "ArrowUp" ? change : -change));
            }}
            className="w-full min-w-0 bg-transparent font-mono text-[13px] text-neutral-100 placeholder:font-sans placeholder:text-neutral-500 focus:outline-none"
          />
          <span aria-hidden="true" className="shrink-0 text-xs text-neutral-500 select-none">
            {unit}
          </span>
        </div>
        {children}
      </div>
    </Row>
  );
}
