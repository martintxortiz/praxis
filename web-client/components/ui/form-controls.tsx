"use client";

import { Checkbox } from "@base-ui/react/checkbox";
import { Combobox } from "@base-ui/react/combobox";
import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { Select } from "@base-ui/react/select";
import { Checkmark, ChevronDown, Search, Subtract } from "@carbon/icons-react";
import type { ComponentType, ReactNode } from "react";
import { cn } from "@/lib/cn";
import { OverflowText } from "./overflow-text";
import { PopupScrollArea } from "./scroll-area";
import { BARE_INPUT, FOCUS_RING, PANEL_FIELD, POPUP, POPUP_ICON, POPUP_ITEM } from "./styles";

/**
 * Controls for one value. When several items are edited together and their values differ, `value` is undefined
 * and the control shows "Mixed".
 */

export type Icon = ComponentType<{ size?: number; className?: string }>;

export interface Option<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly icon?: Icon;
  /** Replaces the default muted icon color. */
  readonly iconClassName?: string;
  /** Extra styling on the label text, such as bold or a color. */
  readonly labelClassName?: string;
  /** Shown on a segment without an icon, where the label may not fit. */
  readonly shortLabel?: string;
}

/** A label with its control. `id` is that of the control, so that clicking the label works too. */
export function FieldRow({
  label,
  id,
  isRequired,
  className,
  children,
}: {
  label: string;
  id?: string;
  isRequired?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const Label = id ? "label" : "span";
  return (
    <div className={cn("grid grid-cols-[max(6rem,30%)_minmax(0,1fr)] items-start gap-2 pl-2 text-[13px]", className)}>
      <Label htmlFor={id} className="flex h-7 min-w-0 items-center justify-between text-neutral-300">
        <OverflowText>{label}</OverflowText>
        {isRequired && (
          <span aria-hidden="true" className="text-accent">
            *
          </span>
        )}
      </Label>
      {children}
    </div>
  );
}

/** Choice between a few options that are all visible. The arrow keys move between them. */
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
    <RadioGroup
      aria-label={label}
      value={value ?? null}
      onValueChange={(next) => next !== null && onChange(next)}
      className="flex h-7 w-full min-w-0 rounded-[2px] bg-surface-hover"
    >
      {options.map((option) => (
        <Radio.Root
          key={option.value}
          value={option.value}
          title={option.label}
          aria-label={option.icon && option.label}
          className={cn(
            "flex min-w-0 flex-1 cursor-pointer items-center justify-center rounded-[2px] px-0.5 text-neutral-400 select-none transition-colors hover:bg-surface-active hover:text-neutral-100 data-[checked]:bg-surface-raised data-[checked]:text-white",
            FOCUS_RING,
          )}
        >
          {option.icon ? (
            <option.icon size={16} className="shrink-0" />
          ) : (
            <span className="truncate font-mono text-[11px] leading-none font-medium tracking-tight">{option.shortLabel ?? option.label}</span>
          )}
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}

const SELECT_TRIGGER = cn(
  FOCUS_RING,
  "flex h-7 w-full min-w-0 cursor-pointer items-center justify-between gap-2 px-2 text-[13px] text-neutral-100 data-[disabled]:cursor-not-allowed data-[disabled]:opacity-60",
);

/** The icon of an option in front of its label. `iconClassName` is for icons without a color of their own. */
const WithIcon = ({
  option,
  iconClassName = "shrink-0 text-neutral-400",
  children,
}: {
  option: Option<string> | null | undefined;
  iconClassName?: string;
  children: ReactNode;
}) => (
  <span className="flex min-w-0 items-center gap-2">
    {option?.icon && <option.icon size={16} className={option.iconClassName ? cn("shrink-0", option.iconClassName) : iconClassName} />}
    {children}
  </span>
);

/** Drop-down list. */
export function SelectControl<T extends string>({
  id,
  label,
  options,
  value,
  placeholder = "Mixed",
  disabled,
  autoFocus,
  surface = PANEL_FIELD,
  onChange,
}: {
  id?: string;
  label: string;
  options: readonly Option<T>[];
  value: T | undefined;
  /** Shown without a value. */
  placeholder?: string;
  disabled?: boolean;
  /** Gets the focus first when its dialog opens. */
  autoFocus?: boolean;
  surface?: string;
  onChange: (value: T) => void;
}) {
  const active = options.find((option) => option.value === value);
  return (
    <Select.Root items={options} value={value ?? null} disabled={disabled} onValueChange={(next) => next !== null && onChange(next)}>
      <Select.Trigger id={id} aria-label={label} data-autofocus={autoFocus || undefined} className={cn(SELECT_TRIGGER, surface)}>
        <WithIcon option={active}>
          <Select.Value className={cn("min-w-0", active?.labelClassName)}>
            <OverflowText>{active?.label ?? placeholder}</OverflowText>
          </Select.Value>
        </WithIcon>
        <Select.Icon className="shrink-0 text-neutral-400">
          <ChevronDown size={16} />
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Positioner align="end" alignItemWithTrigger={false} className="z-50 outline-none" sideOffset={4}>
          <Select.Popup className={cn(POPUP, "max-h-60 min-w-[var(--anchor-width)]")}>
            <PopupScrollArea>
              <Select.List className="flex flex-col gap-px">
                {options.map((option) => (
                  <Select.Item key={option.value} value={option.value} className={cn(POPUP_ITEM, "justify-between pr-1")}>
                    <WithIcon option={option} iconClassName={POPUP_ICON}>
                      <Select.ItemText className={cn("min-w-0", option.labelClassName)}>
                        <OverflowText>{option.label}</OverflowText>
                      </Select.ItemText>
                    </WithIcon>
                    <Select.ItemIndicator className="shrink-0 text-neutral-100">
                      <Checkmark size={16} />
                    </Select.ItemIndicator>
                  </Select.Item>
                ))}
              </Select.List>
            </PopupScrollArea>
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  );
}

/** More options than this make opening the list slow, and nobody scrolls through them. */
const MAX_LISTED = 200;

/** Drop-down list with a search box, for lists that can get long. */
export function SearchSelectControl<T extends string>({
  id,
  label,
  options,
  value,
  onChange,
}: {
  id?: string;
  label: string;
  options: readonly Option<T>[];
  value: T | undefined;
  onChange: (value: T) => void;
}) {
  const active = options.find((option) => option.value === value) ?? null;
  return (
    <Combobox.Root
      items={options}
      limit={MAX_LISTED}
      value={active}
      isItemEqualToValue={(a, b) => a.value === b.value}
      onValueChange={(next) => next && onChange(next.value)}
      autoHighlight
    >
      <Combobox.Trigger id={id} aria-label={label} className={cn(SELECT_TRIGGER, PANEL_FIELD)}>
        <WithIcon option={active}>
          <OverflowText className={active?.labelClassName}>{active?.label ?? "Mixed"}</OverflowText>
        </WithIcon>
        <ChevronDown size={16} className="shrink-0 text-neutral-400" />
      </Combobox.Trigger>
      <Combobox.Portal>
        <Combobox.Positioner align="end" className="z-50 outline-none" sideOffset={4}>
          <Combobox.Popup aria-label={label} className={cn(POPUP, "max-h-60 w-[var(--anchor-width)] min-w-48")}>
            <div className="flex h-7 shrink-0 items-center gap-2 px-2 text-neutral-400">
              <Search size={16} aria-hidden="true" className="shrink-0" />
              <Combobox.Input aria-label={`Search ${label.toLowerCase()}`} placeholder="Search" className={BARE_INPUT} />
            </div>
            <Combobox.Empty>
              <div className="px-2 py-1 text-neutral-400">No matches</div>
            </Combobox.Empty>
            <PopupScrollArea>
              <Combobox.List className="flex flex-col gap-px outline-none">
                {(option: Option<T>) => (
                  <Combobox.Item key={option.value} value={option} className={cn(POPUP_ITEM, "shrink-0 justify-between pr-1")}>
                    <WithIcon option={option} iconClassName={POPUP_ICON}>
                      <OverflowText className={option.labelClassName}>{option.label}</OverflowText>
                    </WithIcon>
                    <Combobox.ItemIndicator className="shrink-0 text-neutral-100">
                      <Checkmark size={16} />
                    </Combobox.ItemIndicator>
                  </Combobox.Item>
                )}
              </Combobox.List>
            </PopupScrollArea>
            {options.length > MAX_LISTED && (
              <div className="shrink-0 px-2 pt-1 text-xs text-neutral-400">Shows up to {MAX_LISTED}. Search to find others.</div>
            )}
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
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
        // The clickable area is 28px, as high as the other controls.
        "relative flex size-4 shrink-0 cursor-pointer before:absolute before:-inset-1.5 items-center justify-center text-white data-[checked]:bg-accent data-[checked]:hover:bg-accent data-[indeterminate]:bg-accent",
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
