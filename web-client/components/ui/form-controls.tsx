"use client";

import { Checkbox } from "@base-ui/react/checkbox";
import { Select } from "@base-ui/react/select";
import { Checkmark, ChevronDown, Subtract, type CarbonIconType } from "@carbon/icons-react";
import type { ComponentType } from "react";
import { cn } from "@/lib/cn";
import { FOCUS_RING, POPUP_CLASS, POPUP_ICON_CLASS, POPUP_ITEM_CLASS } from "@/lib/ui";

export type ControlIcon = CarbonIconType | ComponentType<{ size?: number; className?: string; "aria-hidden"?: boolean | "true" | "false" }>;

export type SelectOption<T extends string> = {
  readonly value: T;
  readonly label: string;
  readonly icon?: CarbonIconType | null;
};

export type SegmentedOption<T extends string> = {
  readonly value: T;
  readonly label: string;
  readonly shortLabel?: string;
  readonly icon?: ControlIcon;
};

export function SegmentedControl<T extends string>({
  ariaLabel,
  items,
  value,
  mixed = false,
  disabled = false,
  surfaceClassName = "bg-surface-hover",
  onChange,
}: {
  ariaLabel: string;
  items: readonly SegmentedOption<T>[];
  value: T | null;
  mixed?: boolean;
  disabled?: boolean;
  surfaceClassName?: string;
  onChange: (next: T) => void;
}) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={cn(
        "flex h-7 w-full min-w-0 items-center gap-0.5 rounded-[2px] p-0.5",
        surfaceClassName,
        disabled && "opacity-60",
      )}
    >
      {items.map(({ value: itemVal, label: itemLabel, shortLabel, icon: Icon }) => {
        const active = !mixed && value === itemVal;
        return (
          <button
            key={itemVal}
            type="button"
            disabled={disabled}
            title={itemLabel}
            aria-label={itemLabel}
            aria-pressed={active}
            onClick={() => onChange(itemVal)}
            className={cn(
              "flex h-full min-w-0 flex-1 cursor-pointer items-center justify-center rounded-[1px] px-0.5 select-none transition-colors disabled:cursor-not-allowed",
              FOCUS_RING,
              active
                ? "bg-surface-raised text-white"
                : "text-neutral-400 hover:bg-surface-active hover:text-neutral-100",
            )}
          >
            {Icon ? (
              <Icon size={16} aria-hidden="true" className="shrink-0" />
            ) : (
              <span className="truncate font-mono text-[11px] leading-none font-medium tracking-tight">
                {shortLabel ?? itemLabel}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function SelectControl<T extends string>({
  ariaLabel,
  items,
  value,
  mixed = false,
  disabled = false,
  allowEmpty = false,
  scrollable = false,
  triggerClassName,
  onChange,
}: {
  ariaLabel: string;
  items: readonly SelectOption<T>[];
  value: T;
  mixed?: boolean;
  disabled?: boolean;
  allowEmpty?: boolean;
  scrollable?: boolean;
  triggerClassName?: string;
  onChange: (next: T) => void;
}) {
  const activeOption = !mixed ? items.find((o) => o.value === value) : undefined;
  const ActiveIcon = activeOption?.icon ?? null;

  return (
    <Select.Root
      items={items}
      value={mixed ? null : value}
      disabled={disabled}
      onValueChange={(next) => {
        if (next !== null && (allowEmpty || next)) onChange(next);
      }}
    >
      <Select.Trigger
        aria-label={ariaLabel}
        className={cn(
          FOCUS_RING,
          "flex h-7 w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-[2px] px-2 text-[13px] text-neutral-100 data-[disabled]:cursor-not-allowed data-[disabled]:opacity-60",
          triggerClassName,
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
          <Select.Popup
            className={cn(
              POPUP_CLASS,
              "min-w-[var(--anchor-width)]",
              scrollable && "max-h-60 overflow-y-auto",
            )}
          >
            <Select.List className="flex flex-col gap-px">
              {items.map(({ value: itemVal, label: itemLabel, icon: Icon }) => (
                <Select.Item
                  key={itemVal || "__empty__"}
                  value={itemVal}
                  className={cn(POPUP_ITEM_CLASS, "justify-between pr-1")}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    {Icon && <Icon size={16} className={POPUP_ICON_CLASS} />}
                    <Select.ItemText className="truncate">{itemLabel}</Select.ItemText>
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
  checked,
  indeterminate = false,
  surfaceClassName = "bg-surface-hover hover:bg-surface-active",
  onCheckedChange,
}: {
  id?: string;
  checked: boolean;
  indeterminate?: boolean;
  surfaceClassName?: string;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <Checkbox.Root
      id={id}
      checked={indeterminate ? false : checked}
      indeterminate={indeterminate}
      onCheckedChange={onCheckedChange}
      className={cn(
        "flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-[2px] border border-line text-white data-[checked]:border-accent data-[checked]:bg-accent data-[checked]:hover:bg-accent data-[indeterminate]:border-accent data-[indeterminate]:bg-accent",
        surfaceClassName,
        FOCUS_RING,
      )}
    >
      <Checkbox.Indicator className="flex items-center justify-center">
        {indeterminate ? <Subtract size={12} /> : <Checkmark size={12} />}
      </Checkbox.Indicator>
    </Checkbox.Root>
  );
}
