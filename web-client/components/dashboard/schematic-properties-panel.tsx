"use client";

import {
  AlignHorizontalLeft,
  AlignHorizontalRight,
  AlignVerticalBottom,
  AlignVerticalTop,
  ArrowLeft,
  ArrowRight,
  PanHorizontal,
  PanVertical,
  Stop,
  TextAlignCenter,
  TextAlignLeft,
  TextAlignRight,
} from "@carbon/icons-react";
import { Suspense, use, useId, useState, type ReactNode } from "react";
import { ColorPickerField } from "@/components/ui/color-picker";
import {
  CheckboxControl,
  SegmentedControl,
  SelectControl,
  type SegmentedOption,
  type SelectOption,
} from "@/components/ui/form-controls";
import { IconButton } from "@/components/ui/icon-button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/cn";
import type { ChannelLeafType, ChannelNode } from "@/lib/nodes";
import {
  CONNECTION_ARROWS,
  CONNECTION_LINE_STYLES,
  SCHEMATIC_STYLE,
  VALUE_SIZE_PRESETS,
  clampBorderRadius,
  clampBorderWidth,
  clampConnectionWidth,
  clampLabelSize,
  clampWidgetDimension,
  getConnectionArrow,
  getConnectionLabel,
  getConnectionLabelSize,
  getConnectionLineStyle,
  getConnectionShowLabel,
  getConnectionStrokeColor,
  getConnectionStrokeWidth,
  getWidgetBorderRadius,
  getWidgetBorderWidth,
  getWidgetFillColor,
  getWidgetLabel,
  getWidgetLabelDirection,
  getWidgetLabelPosition,
  getWidgetLabelSize,
  getWidgetShowLabel,
  getWidgetStrokeColor,
  getWidgetTextAlign,
  getWidgetValueSize,
  getWidgetValveOrientation,
  getWidgetValveSize,
  type LabelDirection,
  type LabelPosition,
  type SchematicAssetWidget,
  type SchematicChannelWidget,
  type SchematicConnection,
  type SchematicConnectionPropertyPatch,
  type SchematicLabelWidget,
  type SchematicWidget,
  type SchematicWidgetPropertyPatch,
  type TextAlign,
  type ValueSizePreset,
  type ValveOrientation,
} from "@/lib/schematic";
import { FOCUS_RING } from "@/lib/ui";
import { CHANNEL_ICONS } from "./config";
import { useDashboard, type SchematicSelectionPatch } from "./dashboard-provider";

const SECTION_CLASS = "flex h-7 shrink-0 items-center bg-surface-section/50 px-2 text-xs leading-none text-neutral-400 uppercase";
const FIELD_SURFACE = "rounded-[2px] bg-surface-hover hover:bg-surface-active";
const FIELD_CLASS = cn(FIELD_SURFACE, FOCUS_RING, "h-7 min-w-0 w-full px-2 text-[13px] text-neutral-100 placeholder:text-neutral-500");

const POSITION_OPTIONS: readonly SegmentedOption<LabelPosition>[] = [
  { value: "top", label: "Top", icon: AlignVerticalTop },
  { value: "bottom", label: "Bottom", icon: AlignVerticalBottom },
  { value: "left", label: "Left", icon: AlignHorizontalLeft },
  { value: "right", label: "Right", icon: AlignHorizontalRight },
];

const TEXT_ALIGN_OPTIONS: readonly SegmentedOption<TextAlign>[] = [
  { value: "left", label: "Left", icon: TextAlignLeft },
  { value: "center", label: "Center", icon: TextAlignCenter },
  { value: "right", label: "Right", icon: TextAlignRight },
];

const LABEL_DIRECTION_OPTIONS: readonly SegmentedOption<LabelDirection>[] = [
  { value: "left", label: "Left", icon: ArrowLeft },
  { value: "center", label: "Center", icon: Stop },
  { value: "right", label: "Right", icon: ArrowRight },
];

const VALVE_ORIENTATION_OPTIONS: readonly SegmentedOption<ValveOrientation>[] = [
  { value: "horizontal", label: "Horizontal", icon: PanHorizontal },
  { value: "vertical", label: "Vertical", icon: PanVertical },
];

const SIZE_OPTIONS: readonly SegmentedOption<ValueSizePreset>[] = VALUE_SIZE_PRESETS.map(
  ({ value, label, shortLabel }) => ({ value, label, shortLabel }),
);

const mixedOf = <T,>(values: readonly T[]) => ({ value: values[0], mixed: values.some((v) => v !== values[0]) });

function Row({ label, htmlFor, children }: { label: string; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[max(6rem,30%)_minmax(0,1fr)] items-start gap-2 pl-2 text-[13px]">
      {htmlFor ? (
        <label htmlFor={htmlFor} className="flex h-7 items-center truncate text-neutral-300">{label}</label>
      ) : (
        <span className="flex h-7 items-center truncate text-neutral-300">{label}</span>
      )}
      {children}
    </div>
  );
}

function TextField({ label, state, placeholder, onChange }: { label: string; state: { value: string; mixed: boolean }; placeholder?: string; onChange: (next: string) => void }) {
  const id = useId();
  return (
    <Row label={label} htmlFor={id}>
      <input
        id={id}
        type="text"
        value={state.mixed ? "" : state.value}
        placeholder={state.mixed ? "Mixed" : placeholder}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur(); }}
        className={FIELD_CLASS}
      />
    </Row>
  );
}

function CheckboxField({ label, state, onChange }: { label: string; state: { value: boolean; mixed: boolean }; onChange: (checked: boolean) => void }) {
  const id = useId();
  return (
    <Row label={label} htmlFor={id}>
      <div className="flex h-7 items-center">
        <CheckboxControl id={id} checked={state.value} indeterminate={state.mixed} onCheckedChange={onChange} />
      </div>
    </Row>
  );
}

function ColorField({ label, state, pickerFallback, allowClear = false, onChange }: {
  label: string; state: { value: string | null; mixed: boolean }; pickerFallback: string; allowClear?: boolean; onChange: (next: string) => void;
}) {
  const id = useId();
  return (
    <Row label={label} htmlFor={id}>
      <ColorPickerField inputId={id} label={label} value={state.value} mixed={state.mixed} pickerFallback={pickerFallback} allowClear={allowClear} surfaceClassName={FIELD_SURFACE} onChange={onChange} />
    </Row>
  );
}

function SelectField<T extends string>({ label, items, state, allowEmpty, scrollable, onChange }: {
  label: string; items: readonly SelectOption<T>[]; state: { value: T; mixed: boolean }; allowEmpty?: boolean; scrollable?: boolean; onChange: (next: T) => void;
}) {
  return (
    <Row label={label}>
      <SelectControl ariaLabel={label} items={items} value={state.value} mixed={state.mixed} allowEmpty={allowEmpty} scrollable={scrollable} triggerClassName={FIELD_SURFACE} onChange={onChange} />
    </Row>
  );
}

function SegmentedField<T extends string>({ label, items, state, onChange }: {
  label: string; items: readonly SegmentedOption<T>[]; state: { value: T | null; mixed: boolean }; onChange: (next: T) => void;
}) {
  return (
    <Row label={label}>
      <SegmentedControl ariaLabel={label} items={items} value={state.value} mixed={state.mixed} onChange={onChange} />
    </Row>
  );
}

function PxField({ label, state, clamp, step = 1, shiftStep = 4, onChange }: {
  label: string; state: { value: number; mixed: boolean }; clamp: (v: number) => number | null; step?: number; shiftStep?: number; onChange: (next: number) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <Row label={label} htmlFor={id}>
      <div className={cn(FIELD_SURFACE, "flex h-7 w-full min-w-0 items-center gap-1.5 px-2 focus-within:outline-1 focus-within:outline-neutral-400")}>
        <input
          id={id}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={draft ?? (state.mixed ? "" : String(state.value))}
          placeholder={state.mixed ? "Mixed" : "0"}
          onChange={(e) => {
            setDraft(e.target.value);
            const t = e.target.value.trim();
            if (!t) return;
            const c = clamp(Number(t));
            if (c !== null) onChange(c);
          }}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={() => setDraft(null)}
          onKeyDown={(e) => {
            if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault();
              const parsed = draft?.trim() ? Number(draft.trim()) : Number.NaN;
              const next = clamp((Number.isFinite(parsed) ? parsed : state.value) + (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? shiftStep : step));
              if (next !== null) { setDraft(null); onChange(next); }
            } else if (e.key === "Enter" || e.key === "Escape") { setDraft(null); e.currentTarget.blur(); }
          }}
          className="w-full min-w-0 bg-transparent font-mono text-[13px] text-neutral-100 placeholder:font-sans placeholder:text-neutral-500 focus:outline-none"
        />
        <span aria-hidden="true" className="shrink-0 text-xs text-neutral-500 select-none">px</span>
      </div>
    </Row>
  );
}

function ChannelSourceField({ widgets, onUpdate }: { widgets: readonly SchematicChannelWidget[]; onUpdate: (patch: SchematicWidgetPropertyPatch) => void }) {
  const { channelsPromise } = useDashboard();
  const leaves = (use(channelsPromise) ?? []).filter((n): n is ChannelNode & { type: ChannelLeafType } => n.type !== "ROOT" && n.type !== "GROUP");
  const channel = mixedOf(widgets.map((w) => w.channel));
  const options: SelectOption<string>[] = [
    { value: "", label: "None", icon: null },
    ...leaves.map((ch) => ({ value: ch.key ?? ch.id, label: ch.name, icon: CHANNEL_ICONS[ch.type] })),
  ];
  if (!channel.mixed && channel.value && !options.some((o) => o.value === channel.value)) {
    options.push({ value: channel.value, label: channel.value, icon: null });
  }
  return (
    <SelectField
      label="Channel"
      items={options}
      state={channel}
      allowEmpty
      scrollable
      onChange={(value) => {
        const match = leaves.find((ch) => (ch.key ?? ch.id) === value);
        const autoTitle = match && widgets.length === 1 && (!widgets[0].title || widgets[0].title === "Value");
        onUpdate({ channel: value, ...(autoTitle ? { label: match.name } : {}) });
      }}
    />
  );
}

function WidgetFields({ widgets, onUpdate }: { widgets: readonly SchematicWidget[]; onUpdate: (patch: SchematicWidgetPropertyPatch) => void }) {
  const assets = widgets.filter((w): w is SchematicAssetWidget => w.kind === "asset");
  const boxes = assets.filter((w) => w.asset === "box");
  const valves = assets.filter((w) => w.asset === "flow-valve");
  const labels = widgets.filter((w): w is SchematicLabelWidget => w.kind === "label");
  const channels = widgets.filter((w): w is SchematicChannelWidget => w.kind !== "asset" && w.kind !== "label");
  const showable = [...assets, ...channels];
  const onlyAssets = assets.length === widgets.length;
  const onlyBoxes = boxes.length === widgets.length;
  const onlyValves = valves.length === widgets.length;
  const onlyLabels = labels.length === widgets.length;
  const onlyChannels = channels.length === widgets.length;
  const borderRadiusWidgets = widgets.filter(
    (w) =>
      !(w.kind === "label" && getWidgetLabelDirection(w) !== "center") &&
      !(w.kind === "asset" && w.asset === "flow-valve"),
  );
  const sizeState =
    boxes.length === 0
      ? mixedOf(
          widgets.map((w): ValueSizePreset | null =>
            w.kind === "asset" ? getWidgetValveSize(w) : getWidgetValueSize(w),
          ),
        )
      : null;
  const placeholder = widgets.length === 1 && widgets[0].kind !== "asset" && widgets[0].kind !== "label" ? widgets[0].channel || "Value" : undefined;

  return (
    <div className="flex flex-col gap-2 pt-2">
      <h3 className={SECTION_CLASS}>Properties</h3>
      <TextField label="Label" state={mixedOf(widgets.map(getWidgetLabel))} placeholder={placeholder} onChange={(label) => onUpdate({ label })} />
      {showable.length > 0 && <CheckboxField label="Show" state={mixedOf(showable.map(getWidgetShowLabel))} onChange={(showLabel) => onUpdate({ showLabel })} />}
      {onlyLabels && (
        <SegmentedField label="Direction" items={LABEL_DIRECTION_OPTIONS} state={mixedOf(labels.map(getWidgetLabelDirection))} onChange={(direction) => onUpdate({ direction })} />
      )}
      {onlyAssets && (
        <>
          <SegmentedField label="Position" items={POSITION_OPTIONS} state={mixedOf(assets.map(getWidgetLabelPosition))} onChange={(labelPosition) => onUpdate({ labelPosition })} />
          <PxField label="Label Size" state={mixedOf(assets.map(getWidgetLabelSize))} clamp={clampLabelSize} onChange={(labelSize) => onUpdate({ labelSize })} />
        </>
      )}
      {onlyValves && (
        <SegmentedField label="Alignment" items={VALVE_ORIENTATION_OPTIONS} state={mixedOf(valves.map(getWidgetValveOrientation))} onChange={(orientation) => onUpdate({ orientation })} />
      )}
      {onlyChannels && (
        <>
          <TextField label="Unit" state={mixedOf(channels.map((w) => w.unit ?? ""))} onChange={(unit) => onUpdate({ unit })} />
          <SegmentedField label="Alignment" items={TEXT_ALIGN_OPTIONS} state={mixedOf(channels.map(getWidgetTextAlign))} onChange={(align) => onUpdate({ align })} />
        </>
      )}
      {sizeState && (
        <SegmentedField label="Size" items={SIZE_OPTIONS} state={sizeState} onChange={(size) => onUpdate({ size })} />
      )}
      {onlyChannels && (
        <>
          <h3 className={cn(SECTION_CLASS, "mt-2")}>Source</h3>
          <Suspense fallback={null}><ChannelSourceField widgets={channels} onUpdate={onUpdate} /></Suspense>
        </>
      )}

      <h3 className={cn(SECTION_CLASS, "mt-2")}>Appearance</h3>
      {onlyBoxes && (
        <>
          <PxField label="Width" state={mixedOf(boxes.map((w) => w.width))} clamp={clampWidgetDimension} shiftStep={10} onChange={(width) => onUpdate({ width })} />
          <PxField label="Height" state={mixedOf(boxes.map((w) => w.height))} clamp={clampWidgetDimension} shiftStep={10} onChange={(height) => onUpdate({ height })} />
        </>
      )}
      <ColorField label="Fill Color" state={mixedOf(widgets.map(getWidgetFillColor))} pickerFallback={SCHEMATIC_STYLE.background} allowClear={assets.length > 0} onChange={(fillColor) => onUpdate({ fillColor })} />
      <ColorField label="Stroke Color" state={mixedOf(widgets.map(getWidgetStrokeColor))} pickerFallback={SCHEMATIC_STYLE.boxStroke} onChange={(strokeColor) => onUpdate({ strokeColor })} />
      <PxField label="Border Width" state={mixedOf(widgets.map(getWidgetBorderWidth))} clamp={clampBorderWidth} onChange={(borderWidth) => onUpdate({ borderWidth })} />
      {borderRadiusWidgets.length > 0 && <PxField label="Border Radius" state={mixedOf(borderRadiusWidgets.map(getWidgetBorderRadius))} clamp={clampBorderRadius} onChange={(borderRadius) => onUpdate({ borderRadius })} />}
    </div>
  );
}

function ConnectionFields({ connections, onUpdate }: { connections: readonly SchematicConnection[]; onUpdate: (patch: SchematicConnectionPropertyPatch) => void }) {
  return (
    <div className="flex flex-col gap-2 pt-2">
      <h3 className={SECTION_CLASS}>Connection</h3>
      <TextField label="Label" state={mixedOf(connections.map(getConnectionLabel))} onChange={(label) => onUpdate({ label })} />
      <CheckboxField label="Show" state={mixedOf(connections.map(getConnectionShowLabel))} onChange={(showLabel) => onUpdate({ showLabel })} />
      <PxField label="Label Size" state={mixedOf(connections.map(getConnectionLabelSize))} clamp={clampLabelSize} onChange={(labelSize) => onUpdate({ labelSize })} />
      <SelectField label="Line Style" items={CONNECTION_LINE_STYLES} state={mixedOf(connections.map(getConnectionLineStyle))} onChange={(lineStyle) => onUpdate({ lineStyle })} />
      <SelectField label="Arrows" items={CONNECTION_ARROWS} state={mixedOf(connections.map(getConnectionArrow))} onChange={(arrow) => onUpdate({ arrow })} />
      <h3 className={cn(SECTION_CLASS, "mt-2")}>Appearance</h3>
      <ColorField label="Stroke Color" state={mixedOf(connections.map(getConnectionStrokeColor))} pickerFallback={SCHEMATIC_STYLE.connectionStroke} onChange={(strokeColor) => onUpdate({ strokeColor })} />
      <PxField label="Stroke Width" state={mixedOf(connections.map(getConnectionStrokeWidth))} clamp={clampConnectionWidth} onChange={(strokeWidth) => onUpdate({ strokeWidth })} />
    </div>
  );
}

function MixedFields({ widgets, connections, onPatch }: { widgets: readonly SchematicWidget[]; connections: readonly SchematicConnection[]; onPatch: (patch: SchematicSelectionPatch) => void }) {
  const showable = widgets.filter((w) => w.kind !== "label");
  const allBoxes = widgets.every((w): w is SchematicAssetWidget => w.kind === "asset");
  return (
    <div className="flex flex-col gap-2 pt-2">
      <h3 className={SECTION_CLASS}>Properties</h3>
      <TextField label="Label" state={mixedOf([...widgets.map(getWidgetLabel), ...connections.map(getConnectionLabel)])} onChange={(label) => onPatch({ widgetPatch: { label }, connectionPatch: { label } })} />
      <CheckboxField label="Show" state={mixedOf([...showable.map(getWidgetShowLabel), ...connections.map(getConnectionShowLabel)])} onChange={(showLabel) => onPatch({ widgetPatch: { showLabel }, connectionPatch: { showLabel } })} />
      {allBoxes && <PxField label="Label Size" state={mixedOf([...widgets.map(getWidgetLabelSize), ...connections.map(getConnectionLabelSize)])} clamp={clampLabelSize} onChange={(labelSize) => onPatch({ widgetPatch: { labelSize }, connectionPatch: { labelSize } })} />}
      <h3 className={cn(SECTION_CLASS, "mt-2")}>Appearance</h3>
      <ColorField label="Stroke Color" state={mixedOf([...widgets.map(getWidgetStrokeColor), ...connections.map(getConnectionStrokeColor)])} pickerFallback={SCHEMATIC_STYLE.connectionStroke} onChange={(strokeColor) => onPatch({ widgetPatch: { strokeColor }, connectionPatch: { strokeColor } })} />
      <PxField label="Stroke Width" state={mixedOf([...widgets.map(getWidgetBorderWidth), ...connections.map(getConnectionStrokeWidth)])} clamp={clampConnectionWidth} onChange={(w) => onPatch({ widgetPatch: { borderWidth: w }, connectionPatch: { strokeWidth: w } })} />
    </div>
  );
}

export function SchematicPropertiesPanel({ widgets, connections, onPatch, onBackToAssets }: {
  widgets: readonly SchematicWidget[]; connections: readonly SchematicConnection[]; onPatch: (patch: SchematicSelectionPatch) => void; onBackToAssets: () => void;
}) {
  if (widgets.length === 0 && connections.length === 0) return null;
  const widgetKey = widgets.map((w) => w.id).join(",");
  const connKey = connections.map((c) => c.id).join(",");
  return (
    <>
      <div className="shrink-0 px-1 pt-1 pb-px">
        <div className="flex h-7 items-center justify-between gap-0.5">
          <IconButton icon={ArrowLeft} label="Back to assets" onClick={onBackToAssets} />
        </div>
      </div>
      <ScrollArea contentClassName="px-3 pb-3">
        {widgets.length > 0 && connections.length > 0 ? (
          <MixedFields key={`${widgetKey}|${connKey}`} widgets={widgets} connections={connections} onPatch={onPatch} />
        ) : widgets.length > 0 ? (
          <WidgetFields key={widgetKey} widgets={widgets} onUpdate={(widgetPatch) => onPatch({ widgetPatch })} />
        ) : (
          <ConnectionFields key={connKey} connections={connections} onUpdate={(connectionPatch) => onPatch({ connectionPatch })} />
        )}
      </ScrollArea>
    </>
  );
}
