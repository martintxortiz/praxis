"use client";

import { Checkbox } from "@base-ui/react/checkbox";
import { Select } from "@base-ui/react/select";
import { Checkmark, ChevronDown, Subtract } from "@carbon/icons-react";
import type { ComponentType } from "react";
import { cn } from "@/lib/cn";
import { FOCUS_RING, PANEL_FIELD, POPUP, POPUP_ICON, POPUP_ITEM } from "./styles";

/**
 * Controls for one value. When several items are edited together and their values differ, `value` is undefined
 * and the control shows "Mixed".
 */

export type Icon = ComponentType<{ size?: number; className?: string }>;

export interface Option<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly icon?: Icon;
  /** Shown on a segment without an icon, where the label may not fit. */
  readonly shortLabel?: string;
}

/** Row of buttons of which one is active. */
export function SegmentedControl<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly Option<T>[];
  value: T | null | undefined;
  onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex h-7 w-full min-w-0 items-center gap-0.5 rounded-[2px] bg-surface-hover p-0.5">
      {options.map((option) => {
        const isActive = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            title={option.label}
            aria-label={option.label}
            aria-pressed={isActive}
            onClick={() => onChange(option.value)}
            className={cn(
              "flex h-full min-w-0 flex-1 cursor-pointer items-center justify-center rounded-[1px] px-0.5 select-none transition-colors",
              FOCUS_RING,
              isActive ? "bg-surface-raised text-white" : "text-neutral-400 hover:bg-surface-active hover:text-neutral-100",
            )}
          >
            {option.icon ? (
              <option.icon size={16} className="shrink-0" />
            ) : (
              <span className="truncate font-mono text-[11px] leading-none font-medium tracking-tight">{option.shortLabel ?? option.label}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** Drop-down list. */
export function SelectControl<T extends string>({
  label,
  options,
  value,
  disabled,
  className = PANEL_FIELD,
  onChange,
}: {
  label: string;
  options: readonly Option<T>[];
  value: T | undefined;
  disabled?: boolean;
  className?: string;
  onChange: (value: T) => void;
}) {
  const ActiveIcon = options.find((option) => option.value === value)?.icon;
  return (
    <Select.Root items={options} value={value ?? null} disabled={disabled} onValueChange={(next) => next !== null && onChange(next)}>
      <Select.Trigger
        aria-label={label}
        className={cn(
          FOCUS_RING,
          "flex h-7 w-full min-w-0 cursor-pointer items-center justify-between gap-2 px-2 text-[13px] text-neutral-100 data-[disabled]:cursor-not-allowed data-[disabled]:opacity-60",
          className,
        )}
      >
        <span className="flex min-w-0 items-center gap-2">
          {ActiveIcon && <ActiveIcon size={16} className="shrink-0 text-neutral-400" />}
          <Select.Value placeholder="Mixed" className="truncate" />
        </span>
        <Select.Icon className="shrink-0 text-neutral-400">
          <ChevronDown size={16} />
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Positioner className="z-50 outline-none" sideOffset={4}>
          <Select.Popup className={cn(POPUP, "max-h-60 min-w-[var(--anchor-width)] overflow-y-auto")}>
            <Select.List className="flex flex-col gap-px">
              {options.map((option) => (
                <Select.Item key={option.value} value={option.value} className={cn(POPUP_ITEM, "justify-between pr-1")}>
                  <span className="flex min-w-0 items-center gap-2">
                    {option.icon && <option.icon size={16} className={POPUP_ICON} />}
                    <Select.ItemText className="truncate">{option.label}</Select.ItemText>
                  </span>
                  <Select.ItemIndicator className="shrink-0 text-accent">
                    <Checkmark size={16} />
                  </Select.ItemIndicator>
                </Select.Item>
              ))}
            </Select.List>
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  );
}

export function CheckboxControl({
  id,
  value,
  surface = PANEL_FIELD,
  onChange,
}: {
  id?: string;
  value: boolean | undefined;
  surface?: string;
  onChange: (value: boolean) => void;
}) {
  return (
    <Checkbox.Root
      id={id}
      checked={value ?? false}
      indeterminate={value === undefined}
      onCheckedChange={onChange}
      className={cn(
        "flex size-4 shrink-0 cursor-pointer items-center justify-center border border-line text-white data-[checked]:border-accent data-[checked]:bg-accent data-[checked]:hover:bg-accent data-[indeterminate]:border-accent data-[indeterminate]:bg-accent",
        surface,
        FOCUS_RING,
      )}
    >
      <Checkbox.Indicator className="flex items-center justify-center">
        {value === undefined ? <Subtract size={12} /> : <Checkmark size={12} />}
      </Checkbox.Indicator>
    </Checkbox.Root>
  );
}
