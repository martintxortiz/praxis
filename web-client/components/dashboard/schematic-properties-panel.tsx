"use client";

import {
  ArrowLeft,
  ArrowsHorizontal,
  Reset,
  RotateClockwise,
  RotateCounterclockwise,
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
  getWidgetMirror,
  getWidgetSequenceState,
  getWidgetSequenceSubtitle,
  getWidgetShowLabel,
  getWidgetStrokeColor,
  getWidgetTextAlign,
  getWidgetToggleLeft,
  getWidgetToggleRight,
  getWidgetToggleValue,
  getWidgetValueSize,
  getWidgetValveRotation,
  getWidgetValveSize,
  getWidgetValveState,
  isChannelWidget,
  isInteractiveValveWidget,
  normalizeRotation,
  resolveWidgetSymbol,
  type ConnectionArrow,
  type ConnectionLineStyle,
  type LabelDirection,
  type LabelPosition,
  type SchematicAssetWidget,
  type SchematicChannelWidget,
  type SchematicConnection,
  type SchematicConnectionPropertyPatch,
  type SchematicLabelWidget,
  type SchematicSequenceWidget,
  type SchematicToggleWidget,
  type SchematicWidget,
  type SchematicWidgetPropertyPatch,
  type SequenceState,
  type TextAlign,
  type ToggleSide,
  type ValueSizePreset,
  type ValveState,
} from "@/lib/schematic";
import { FOCUS_RING } from "@/lib/ui";
import { CHANNEL_ICONS } from "./config";
import { useDashboard, type SchematicSelectionPatch } from "./dashboard-provider";

const SECTION_CLASS = "flex h-7 shrink-0 items-center bg-surface-section/50 px-2 text-xs leading-none text-neutral-400 uppercase";
const FIELD_SURFACE = "rounded-[2px] bg-surface-hover hover:bg-surface-active";
const FIELD_CLASS = cn(FIELD_SURFACE, FOCUS_RING, "h-7 min-w-0 w-full px-2 text-[13px] text-neutral-100 placeholder:text-neutral-500");

type SvgIconProps = { size?: number; className?: string; "aria-hidden"?: boolean | "true" | "false" };

function Glyph({ size = 16, className, children, ...rest }: SvgIconProps & { children: ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={className} {...rest}>
      {children}
    </svg>
  );
}

// Clear schematic icons: outlined element square + solid outside label bar.
const PosTopIcon = (p: SvgIconProps) => (
  <Glyph {...p}>
    <rect x="4" y="2" width="8" height="2" rx="0.75" fill="currentColor" />
    <rect x="3.5" y="6" width="9" height="8" rx="1" stroke="currentColor" strokeOpacity="0.55" strokeWidth="1.25" />
  </Glyph>
);
const PosBottomIcon = (p: SvgIconProps) => (
  <Glyph {...p}>
    <rect x="3.5" y="2" width="9" height="8" rx="1" stroke="currentColor" strokeOpacity="0.55" strokeWidth="1.25" />
    <rect x="4" y="12" width="8" height="2" rx="0.75" fill="currentColor" />
  </Glyph>
);
const PosLeftIcon = (p: SvgIconProps) => (
  <Glyph {...p}>
    <rect x="2" y="4" width="2" height="8" rx="0.75" fill="currentColor" />
    <rect x="6" y="3.5" width="8" height="9" rx="1" stroke="currentColor" strokeOpacity="0.55" strokeWidth="1.25" />
  </Glyph>
);
const PosRightIcon = (p: SvgIconProps) => (
  <Glyph {...p}>
    <rect x="2" y="3.5" width="8" height="9" rx="1" stroke="currentColor" strokeOpacity="0.55" strokeWidth="1.25" />
    <rect x="12" y="4" width="2" height="8" rx="0.75" fill="currentColor" />
  </Glyph>
);

// Label badge shapes matching the exact canvas geometry.
const ShapeLeftIcon = (p: SvgIconProps) => (
  <Glyph {...p}>
    <path d="M5 4H13.5L11 8L13.5 12H5L2.5 8Z" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round" />
  </Glyph>
);
const ShapeBoxIcon = (p: SvgIconProps) => (
  <Glyph {...p}>
    <rect x="2.5" y="4" width="11" height="8" rx="1" stroke="currentColor" strokeWidth="1.25" />
  </Glyph>
);
const ShapeRightIcon = (p: SvgIconProps) => (
  <Glyph {...p}>
    <path d="M2.5 4H11L13.5 8L11 12H2.5L5 8Z" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round" />
  </Glyph>
);

// Connection arrow endpoint icons.
const ArrowNoneIcon = (p: SvgIconProps) => (
  <Glyph {...p}>
    <path d="M2.5 8H13.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
  </Glyph>
);
const ArrowStartIcon = (p: SvgIconProps) => (
  <Glyph {...p}>
    <path d="M5.5 8H13.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    <path d="M2 8L6 5.25V10.75Z" fill="currentColor" />
  </Glyph>
);
const ArrowEndIcon = (p: SvgIconProps) => (
  <Glyph {...p}>
    <path d="M2.5 8H10.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    <path d="M14 8L10 5.25V10.75Z" fill="currentColor" />
  </Glyph>
);
const ArrowBothIcon = (p: SvgIconProps) => (
  <Glyph {...p}>
    <path d="M5.5 8H10.5" stroke="currentColor" strokeWidth="1.4" />
    <path d="M2 8L6 5.25V10.75Z M14 8L10 5.25V10.75Z" fill="currentColor" />
  </Glyph>
);

const POSITION_OPTIONS: readonly SegmentedOption<LabelPosition>[] = [
  { value: "top", label: "Label above", icon: PosTopIcon },
  { value: "bottom", label: "Label below", icon: PosBottomIcon },
  { value: "left", label: "Label on left", icon: PosLeftIcon },
  { value: "right", label: "Label on right", icon: PosRightIcon },
];

const TEXT_ALIGN_OPTIONS: readonly SegmentedOption<TextAlign>[] = [
  { value: "left", label: "Align left", icon: TextAlignLeft },
  { value: "center", label: "Align center", icon: TextAlignCenter },
  { value: "right", label: "Align right", icon: TextAlignRight },
];

const LABEL_DIRECTION_OPTIONS: readonly SegmentedOption<LabelDirection>[] = [
  { value: "left", label: "Point left", icon: ShapeLeftIcon },
  { value: "center", label: "Rectangle", icon: ShapeBoxIcon },
  { value: "right", label: "Point right", icon: ShapeRightIcon },
];

const LINE_STYLE_OPTIONS: readonly SegmentedOption<ConnectionLineStyle>[] = [
  { value: "solid", label: "Solid", shortLabel: "Solid" },
  { value: "dashed", label: "Dashed", shortLabel: "Dashed" },
];

const CONNECTION_ARROW_OPTIONS: readonly SegmentedOption<ConnectionArrow>[] = [
  { value: "none", label: "No arrows", icon: ArrowNoneIcon },
  { value: "start", label: "Arrow at start", icon: ArrowStartIcon },
  { value: "end", label: "Arrow at end", icon: ArrowEndIcon },
  { value: "both", label: "Arrows at both ends", icon: ArrowBothIcon },
];

const SIZE_OPTIONS: readonly SegmentedOption<ValueSizePreset>[] = VALUE_SIZE_PRESETS.map(
  ({ value, label, shortLabel }) => ({ value, label, shortLabel }),
);

const SeqPauseIcon = (p: SvgIconProps) => (
  <Glyph {...p}>
    <rect x="4.5" y="4" width="2.5" height="8" rx="0.5" fill="currentColor" />
    <rect x="9" y="4" width="2.5" height="8" rx="0.5" fill="currentColor" />
  </Glyph>
);
const SeqPlayIcon = (p: SvgIconProps) => (
  <Glyph {...p}>
    <path d="M5 4L12.5 8L5 12Z" fill="currentColor" />
  </Glyph>
);
const SeqStopIcon = (p: SvgIconProps) => (
  <Glyph {...p}>
    <rect x="4.5" y="4.5" width="7" height="7" rx="0.5" fill="currentColor" />
  </Glyph>
);

const VALVE_STATE_OPTIONS: readonly SegmentedOption<ValveState>[] = [
  { value: "open", label: "Open", shortLabel: "Open" },
  { value: "closed", label: "Closed", shortLabel: "Closed" },
];

const SEQUENCE_STATE_OPTIONS: readonly SegmentedOption<SequenceState>[] = [
  { value: "paused", label: "Paused", icon: SeqPauseIcon },
  { value: "running", label: "Running", icon: SeqPlayIcon },
  { value: "stopped", label: "Stopped", icon: SeqStopIcon },
];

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

function SegmentedField<T extends string>({ label, ariaLabel, items, state, onChange }: {
  label: string; ariaLabel?: string; items: readonly SegmentedOption<T>[]; state: { value: T | null; mixed: boolean }; onChange: (next: T) => void;
}) {
  return (
    <Row label={label}>
      <SegmentedControl ariaLabel={ariaLabel ?? label} items={items} value={state.value} mixed={state.mixed} onChange={onChange} />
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

function RotationField({
  state,
  onChange,
  onStep,
}: {
  state: { value: number; mixed: boolean };
  onChange: (next: number) => void;
  onStep: (delta: number) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <Row label="Rotation" htmlFor={id}>
      <div className="flex min-w-0 items-center gap-1">
        <div className={cn(FIELD_SURFACE, "flex h-7 min-w-0 flex-1 items-center gap-1.5 px-2 focus-within:outline-1 focus-within:outline-neutral-400")}>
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
              if (!t || t === "-") return;
              const next = normalizeRotation(Number(t));
              if (next !== null) onChange(next);
            }}
            onFocus={(e) => e.currentTarget.select()}
            onBlur={() => setDraft(null)}
            onKeyDown={(e) => {
              if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                e.preventDefault();
                const parsed = draft?.trim() ? Number(draft.trim()) : Number.NaN;
                const delta = (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 15 : 1);
                const next = normalizeRotation((Number.isFinite(parsed) ? parsed : state.value) + delta);
                if (next !== null) { setDraft(null); onChange(next); }
              } else if (e.key === "Enter" || e.key === "Escape") { setDraft(null); e.currentTarget.blur(); }
            }}
            className="w-full min-w-0 bg-transparent font-mono text-[13px] text-neutral-100 placeholder:font-sans placeholder:text-neutral-500 focus:outline-none"
          />
          <span aria-hidden="true" className="shrink-0 text-xs text-neutral-500 select-none">°</span>
        </div>
        <button
          type="button"
          title="Rotate 90° counterclockwise"
          aria-label="Rotate 90° counterclockwise"
          onClick={() => { setDraft(null); onStep(-90); }}
          className={cn(FIELD_SURFACE, FOCUS_RING, "flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center text-neutral-300 hover:text-neutral-100")}
        >
          <RotateCounterclockwise size={16} />
        </button>
        <button
          type="button"
          title="Rotate 90° clockwise"
          aria-label="Rotate 90° clockwise"
          onClick={() => { setDraft(null); onStep(90); }}
          className={cn(FIELD_SURFACE, FOCUS_RING, "flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center text-neutral-300 hover:text-neutral-100")}
        >
          <RotateClockwise size={16} />
        </button>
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
  const boxes = assets.filter((w) => !resolveWidgetSymbol(w));
  const symbolWidgets = assets.filter((w) => Boolean(resolveWidgetSymbol(w)));
  const labels = widgets.filter((w): w is SchematicLabelWidget => w.kind === "label");
  const toggles = widgets.filter((w): w is SchematicToggleWidget => w.kind === "toggle");
  const sequences = widgets.filter((w): w is SchematicSequenceWidget => w.kind === "sequence");
  const channels = widgets.filter(isChannelWidget);
  const showable = [...assets, ...channels, ...toggles, ...sequences];
  const onlyAssets = assets.length === widgets.length;
  const onlyBoxes = boxes.length === widgets.length;
  const onlySymbols = symbolWidgets.length === widgets.length && symbolWidgets.length > 0;
  const interactiveValves = symbolWidgets.filter(isInteractiveValveWidget);
  const onlyInteractiveValves = interactiveValves.length === widgets.length && interactiveValves.length > 0;
  const onlyLabels = labels.length === widgets.length;
  const onlyToggles = toggles.length === widgets.length && toggles.length > 0;
  const onlySequences = sequences.length === widgets.length && sequences.length > 0;
  const onlyChannels = channels.length === widgets.length;
  const borderRadiusWidgets = widgets.filter(
    (w) =>
      !(w.kind === "label" && getWidgetLabelDirection(w) !== "center") &&
      !resolveWidgetSymbol(w),
  );
  const sizeState =
    boxes.length === 0
      ? mixedOf(
          widgets.map((w): ValueSizePreset | null =>
            w.kind === "asset" ? getWidgetValveSize(w) : getWidgetValueSize(w),
          ),
        )
      : null;
  const placeholder = widgets.length === 1 && isChannelWidget(widgets[0]) ? widgets[0].channel || "Value" : undefined;

  const toggleLeftState = onlyToggles ? mixedOf(toggles.map(getWidgetToggleLeft)) : null;
  const toggleRightState = onlyToggles ? mixedOf(toggles.map(getWidgetToggleRight)) : null;
  const toggleStateOptions: readonly SegmentedOption<ToggleSide>[] = onlyToggles
    ? [
        { value: "left", label: toggleLeftState && !toggleLeftState.mixed && toggleLeftState.value ? toggleLeftState.value : "Left" },
        { value: "right", label: toggleRightState && !toggleRightState.mixed && toggleRightState.value ? toggleRightState.value : "Right" },
      ]
    : [];

  const hasElementSection = onlyBoxes || onlySymbols || onlyChannels || onlyLabels || onlyToggles || onlySequences || sizeState !== null;

  return (
    <div className="flex flex-col gap-2 pt-2">
      {/* 1. Label — always first across every element type */}
      <h3 className={SECTION_CLASS}>Label</h3>
      <TextField
        label="Text"
        state={mixedOf(widgets.map(getWidgetLabel))}
        placeholder={placeholder}
        onChange={(label) => {
          const autoShowBox =
            onlyBoxes &&
            label.trim().length > 0 &&
            boxes.every((b) => !b.label && !getWidgetShowLabel(b));
          onUpdate(autoShowBox ? { label, showLabel: true } : { label });
        }}
      />
      {showable.length > 0 && <CheckboxField label="Show" state={mixedOf(showable.map(getWidgetShowLabel))} onChange={(showLabel) => onUpdate({ showLabel })} />}
      {onlyAssets && (
        <>
          <SegmentedField label="Position" items={POSITION_OPTIONS} state={mixedOf(assets.map(getWidgetLabelPosition))} onChange={(labelPosition) => onUpdate({ labelPosition })} />
          <PxField label="Size" state={mixedOf(assets.map(getWidgetLabelSize))} clamp={clampLabelSize} onChange={(labelSize) => onUpdate({ labelSize })} />
        </>
      )}

      {/* 2. Appearance — universal across every element type */}
      <h3 className={cn(SECTION_CLASS, "mt-2")}>Appearance</h3>
      <ColorField label="Fill Color" state={mixedOf(widgets.map(getWidgetFillColor))} pickerFallback={SCHEMATIC_STYLE.background} allowClear={assets.length > 0} onChange={(fillColor) => onUpdate({ fillColor })} />
      <ColorField label="Stroke Color" state={mixedOf(widgets.map(getWidgetStrokeColor))} pickerFallback={SCHEMATIC_STYLE.boxStroke} onChange={(strokeColor) => onUpdate({ strokeColor })} />
      <PxField label="Stroke Width" state={mixedOf(widgets.map(getWidgetBorderWidth))} clamp={clampBorderWidth} onChange={(borderWidth) => onUpdate({ borderWidth })} />
      {borderRadiusWidgets.length > 0 && <PxField label="Border Radius" state={mixedOf(borderRadiusWidgets.map(getWidgetBorderRadius))} clamp={clampBorderRadius} onChange={(borderRadius) => onUpdate({ borderRadius })} />}

      {/* 3. Element — widget-specific geometry/transform/state always after shared sections */}
      {hasElementSection && (
        <>
          <h3 className={cn(SECTION_CLASS, "mt-2")}>Element</h3>
          {onlyBoxes && (
            <>
              <PxField label="Width" state={mixedOf(boxes.map((w) => w.width))} clamp={clampWidgetDimension} shiftStep={10} onChange={(width) => onUpdate({ width })} />
              <PxField label="Height" state={mixedOf(boxes.map((w) => w.height))} clamp={clampWidgetDimension} shiftStep={10} onChange={(height) => onUpdate({ height })} />
            </>
          )}
          {sizeState && (
            <SegmentedField label="Size" ariaLabel="Element Size" items={SIZE_OPTIONS} state={sizeState} onChange={(size) => onUpdate({ size })} />
          )}
          {onlyLabels && (
            <SegmentedField label="Shape" items={LABEL_DIRECTION_OPTIONS} state={mixedOf(labels.map(getWidgetLabelDirection))} onChange={(direction) => onUpdate({ direction })} />
          )}
          {onlyChannels && (
            <SegmentedField label="Text Align" items={TEXT_ALIGN_OPTIONS} state={mixedOf(channels.map(getWidgetTextAlign))} onChange={(align) => onUpdate({ align })} />
          )}
          {onlySymbols && (
            <>
              <RotationField
                state={mixedOf(symbolWidgets.map(getWidgetValveRotation))}
                onChange={(rotation) => onUpdate({ rotation })}
                onStep={(rotationDelta) => onUpdate({ rotationDelta })}
              />
              <CheckboxField label="Flip H" state={mixedOf(symbolWidgets.map(getWidgetMirror))} onChange={(mirror) => onUpdate({ mirror })} />
            </>
          )}
          {onlyInteractiveValves && (
            <SegmentedField
              label="State"
              items={VALVE_STATE_OPTIONS}
              state={mixedOf(interactiveValves.map(getWidgetValveState))}
              onChange={(valveState) => onUpdate({ valveState })}
            />
          )}
          {onlyToggles && toggleLeftState && toggleRightState && (
            <>
              <SegmentedField
                label="State"
                items={toggleStateOptions}
                state={mixedOf(toggles.map(getWidgetToggleValue))}
                onChange={(toggleValue) => onUpdate({ toggleValue })}
              />
              <TextField label="Left" state={toggleLeftState} placeholder="ENABLED" onChange={(toggleLeftLabel) => onUpdate({ toggleLeftLabel })} />
              <TextField label="Right" state={toggleRightState} placeholder="DISABLED" onChange={(toggleRightLabel) => onUpdate({ toggleRightLabel })} />
            </>
          )}
          {onlySequences && (
            <>
              <SegmentedField
                label="State"
                items={SEQUENCE_STATE_OPTIONS}
                state={mixedOf(sequences.map(getWidgetSequenceState))}
                onChange={(sequenceState) => onUpdate({ sequenceState })}
              />
              <TextField
                label="Subtitle"
                state={mixedOf(sequences.map(getWidgetSequenceSubtitle))}
                placeholder="system"
                onChange={(sequenceSubtitle) => onUpdate({ sequenceSubtitle })}
              />
            </>
          )}
        </>
      )}

      {/* 4. Source — telemetry-specific binding always last */}
      {onlyChannels && (
        <>
          <h3 className={cn(SECTION_CLASS, "mt-2")}>Source</h3>
          <Suspense fallback={null}><ChannelSourceField widgets={channels} onUpdate={onUpdate} /></Suspense>
          <TextField label="Unit" state={mixedOf(channels.map((w) => w.unit ?? ""))} onChange={(unit) => onUpdate({ unit })} />
        </>
      )}
    </div>
  );
}

function ConnectionFields({ connections, onUpdate }: { connections: readonly SchematicConnection[]; onUpdate: (patch: SchematicConnectionPropertyPatch) => void }) {
  return (
    <div className="flex flex-col gap-2 pt-2">
      {/* 1. Label — always first */}
      <h3 className={SECTION_CLASS}>Label</h3>
      <TextField label="Text" state={mixedOf(connections.map(getConnectionLabel))} onChange={(label) => onUpdate({ label })} />
      <CheckboxField label="Show" state={mixedOf(connections.map(getConnectionShowLabel))} onChange={(showLabel) => onUpdate({ showLabel })} />
      <PxField label="Size" state={mixedOf(connections.map(getConnectionLabelSize))} clamp={clampLabelSize} onChange={(labelSize) => onUpdate({ labelSize })} />

      {/* 2. Appearance — always second */}
      <h3 className={cn(SECTION_CLASS, "mt-2")}>Appearance</h3>
      <ColorField label="Stroke Color" state={mixedOf(connections.map(getConnectionStrokeColor))} pickerFallback={SCHEMATIC_STYLE.connectionStroke} onChange={(strokeColor) => onUpdate({ strokeColor })} />
      <PxField label="Stroke Width" state={mixedOf(connections.map(getConnectionStrokeWidth))} clamp={clampConnectionWidth} onChange={(strokeWidth) => onUpdate({ strokeWidth })} />

      {/* 3. Connection — type-specific last */}
      <h3 className={cn(SECTION_CLASS, "mt-2")}>Connection</h3>
      <SegmentedField label="Line Style" items={LINE_STYLE_OPTIONS} state={mixedOf(connections.map(getConnectionLineStyle))} onChange={(lineStyle) => onUpdate({ lineStyle })} />
      <SegmentedField label="Arrows" items={CONNECTION_ARROW_OPTIONS} state={mixedOf(connections.map(getConnectionArrow))} onChange={(arrow) => onUpdate({ arrow })} />
    </div>
  );
}

function MixedFields({ widgets, connections, onPatch }: { widgets: readonly SchematicWidget[]; connections: readonly SchematicConnection[]; onPatch: (patch: SchematicSelectionPatch) => void }) {
  const showable = widgets.filter((w) => w.kind !== "label");
  const allAssets = widgets.every((w): w is SchematicAssetWidget => w.kind === "asset");
  return (
    <div className="flex flex-col gap-2 pt-2">
      {/* 1. Label — always first */}
      <h3 className={SECTION_CLASS}>Label</h3>
      <TextField label="Text" state={mixedOf([...widgets.map(getWidgetLabel), ...connections.map(getConnectionLabel)])} onChange={(label) => onPatch({ widgetPatch: { label }, connectionPatch: { label } })} />
      <CheckboxField label="Show" state={mixedOf([...showable.map(getWidgetShowLabel), ...connections.map(getConnectionShowLabel)])} onChange={(showLabel) => onPatch({ widgetPatch: { showLabel }, connectionPatch: { showLabel } })} />
      {allAssets && <PxField label="Size" state={mixedOf([...widgets.map(getWidgetLabelSize), ...connections.map(getConnectionLabelSize)])} clamp={clampLabelSize} onChange={(labelSize) => onPatch({ widgetPatch: { labelSize }, connectionPatch: { labelSize } })} />}

      {/* 2. Appearance — always last */}
      <h3 className={cn(SECTION_CLASS, "mt-2")}>Appearance</h3>
      <ColorField label="Stroke Color" state={mixedOf([...widgets.map(getWidgetStrokeColor), ...connections.map(getConnectionStrokeColor)])} pickerFallback={SCHEMATIC_STYLE.connectionStroke} onChange={(strokeColor) => onPatch({ widgetPatch: { strokeColor }, connectionPatch: { strokeColor } })} />
      <PxField label="Stroke Width" state={mixedOf([...widgets.map(getWidgetBorderWidth), ...connections.map(getConnectionStrokeWidth)])} clamp={clampConnectionWidth} onChange={(w) => onPatch({ widgetPatch: { borderWidth: w }, connectionPatch: { strokeWidth: w } })} />
    </div>
  );
}

function selectionTitle(widgets: readonly SchematicWidget[], connections: readonly SchematicConnection[]): string {
  const total = widgets.length + connections.length;
  if (total > 1) {
    if (widgets.length === 0) return `${connections.length} Connections`;
    if (connections.length === 0) {
      const sym = widgets.every((w) => w.kind === "asset" && w.asset === (widgets[0] as SchematicAssetWidget).asset)
        ? resolveWidgetSymbol(widgets[0])
        : undefined;
      if (sym) return `${widgets.length} ${sym.name}s`;
    }
    return `${total} Selected`;
  }
  if (connections.length === 1) return "Connection";
  const w = widgets[0];
  if (!w) return "";
  if (w.kind === "label") return "Label";
  if (w.kind === "toggle") return "Toggle";
  if (w.kind === "sequence") return "Sequence";
  if (w.kind !== "asset") return "Value";
  return resolveWidgetSymbol(w)?.name ?? "Box";
}

export function SchematicPropertiesPanel({ widgets, connections, onPatch, onConnectionAction, onBackToAssets }: {
  widgets: readonly SchematicWidget[];
  connections: readonly SchematicConnection[];
  onPatch: (patch: SchematicSelectionPatch) => void;
  onConnectionAction?: (op: "reverse" | "reset") => void;
  onBackToAssets: () => void;
}) {
  if (widgets.length === 0 && connections.length === 0) return null;
  const widgetKey = widgets.map((w) => w.id).join(",");
  const connKey = connections.map((c) => c.id).join(",");
  const onlyConns = widgets.length === 0 && connections.length > 0;
  const hasWaypoints = onlyConns && connections.some((c) => Boolean(c.waypoints?.length));
  return (
    <>
      <div className="shrink-0 px-1 pt-1 pb-px">
        <div className="flex h-7 items-center justify-between gap-1">
          <div className="flex min-w-0 items-center gap-1">
            <IconButton icon={ArrowLeft} label="Back to assets" onClick={onBackToAssets} />
            <span className="truncate text-[13px] font-medium text-neutral-200">
              {selectionTitle(widgets, connections)}
            </span>
          </div>
          {onlyConns && onConnectionAction && (
            <div className="flex shrink-0 items-center gap-0.5">
              <IconButton
                icon={ArrowsHorizontal}
                label="Reverse direction"
                onClick={() => onConnectionAction("reverse")}
              />
              {hasWaypoints && (
                <IconButton
                  icon={Reset}
                  label="Reset path"
                  onClick={() => onConnectionAction("reset")}
                />
              )}
            </div>
          )}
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
