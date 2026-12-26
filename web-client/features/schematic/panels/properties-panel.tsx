"use client";

import { ArrowLeft, ArrowsHorizontal, Reset, RotateClockwise, RotateCounterclockwise } from "@carbon/icons-react";
import { Suspense, memo, useDeferredValue, type ReactNode } from "react";
import { SearchSelectControl, type Option } from "@/components/ui/form-controls";
import { IconButton } from "@/components/ui/icon-button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { PANEL_FIELD, SECTION_HEADER } from "@/components/ui/styles";
import { channelUnits } from "@/features/channels/units";
import { channelKey, isLeaf } from "@/features/nodes/node";
import { NODE_TYPES } from "@/features/nodes/node-trees";
import { useNodes } from "@/features/nodes/nodes-context";
import { cn } from "@/lib/cn";
import type { EditorState, SchematicEditor } from "../editing/editor";
import { connectionFields } from "../model/connection";
import type { ItemPatch, SchematicItem } from "../model/document";
import { COLORS } from "../model/style";
import { channelWidget } from "../widgets/channel";
import { chartWidget } from "../widgets/chart";
import { labelFields } from "../widgets/outside-label";
import { definitionOf } from "../widgets/registry";
import { sequenceWidget } from "../widgets/sequence";
import { isValve, symbolOf, symbolPreset, symbolStrokeWidth } from "../widgets/symbol";
import { toggleWidget } from "../widgets/toggle";
import { useEditorState } from "../use-editor-state";
import { CheckboxRow, ChoiceRow, ColorRow, NumberRow, Row, TextRow, commonValue } from "./fields";
import {
  ARROWS,
  CURVES,
  LABEL_POSITIONS,
  LABEL_SHAPES,
  LINE_STYLES,
  RANGES,
  SEQUENCE_STATES,
  SIZES,
  TEXT_ALIGNMENTS,
  VALVE_STATES,
  labelSizeFor,
} from "./options";

/** Edits what is selected on the schematic. */
export function PropertiesPanel({ editor }: { editor: SchematicEditor }) {
  const current = useEditorState(editor, (state) => state);
  const deferred = useDeferredValue(current);
  // A new selection may appear a little later, so that the canvas stays smooth. What is typed has to appear at once.
  const { document, selectedIds } = deferred.selectedIds === current.selectedIds ? current : deferred;
  return <Panel editor={editor} document={document} selectedIds={selectedIds} />;
}

const Panel = memo(function Panel({ editor, document, selectedIds }: { editor: SchematicEditor } & Pick<EditorState, "document" | "selectedIds">) {
  const widgets = document.widgets.filter(({ id }) => selectedIds.has(id));
  const connections = document.connections.filter(({ id }) => selectedIds.has(id));
  const items = [...widgets, ...connections];
  return (
    <>
      <div className="flex shrink-0 items-center gap-1 px-1 pt-1 pb-px">
        <IconButton icon={ArrowLeft} label="Back to assets" onClick={() => editor.closeProperties()} />
        <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-neutral-200">{titleOf(items)}</span>
        {widgets.length === 0 && (
          <div className="flex shrink-0 items-center gap-0.5">
            <IconButton icon={ArrowsHorizontal} label="Reverse direction" onClick={() => editor.reverseSelected()} />
            {connections.some((connection) => connection.waypoints) && (
              <IconButton icon={Reset} label="Reset path" onClick={() => editor.resetSelectedPaths()} />
            )}
          </div>
        )}
      </div>
      <ScrollArea contentClassName="px-3 pb-3">
        {/* The key discards half-typed values when something else is selected. */}
        <Properties key={[...selectedIds].join()} editor={editor} items={items} />
      </ScrollArea>
    </>
  );
});

function titleOf(items: readonly SchematicItem[]): string {
  const names = new Set(items.map(nameOf));
  const [name] = names;
  if (items.length === 1) return name;
  const isNamed = names.size === 1 && items.every((item) => item.kind === "connection" || item.kind === "symbol");
  return isNamed ? `${items.length} ${name}s` : `${items.length} Selected`;
}

function nameOf(item: SchematicItem): string {
  if (item.kind === "connection") return "Connection";
  return (item.kind === "symbol" && symbolOf(item)?.name) || definitionOf(item.kind).name;
}

const mediumLabelSize = (item: SchematicItem) => (item.kind === "connection" ? connectionFields : labelFields).labelSize.fallback;

/** The preset matching the item's label size, or null for a size that was typed before there were presets. */
const labelPreset = (item: SchematicItem) =>
  SIZES.find(({ value }) => "labelSize" in item && item.labelSize === labelSizeFor(value, mediumLabelSize(item)))?.value ?? null;

/** Most properties are shown when everything that is selected has them. */
function Properties({ editor, items }: { editor: SchematicEditor; items: readonly SchematicItem[] }) {
  type Key = keyof ItemPatch;
  type Value<K extends Key> = Exclude<ItemPatch[K], undefined>;

  const valuesOf = <K extends Key>(key: K) => items.flatMap((item) => (key in item ? [(item as ItemPatch)[key] as Value<K>] : []));
  const allHave = (key: Key) => items.every((item) => key in item);
  /** Connects a row to a property. */
  const bind = <K extends Key>(key: K) => ({
    values: valuesOf(key),
    onChange: (value: Value<K>) => editor.edit({ [key]: value }),
  });

  const allAre = (kind: SchematicItem["kind"]) => items.every((item) => item.kind === kind);
  const hasConnections = items.some((item) => item.kind === "connection");
  const hasCard = (item: SchematicItem) => "size" in item;
  const haveOwnSize = items.every((item) => item.kind === "box" || item.kind === "chart");
  const single = items.length === 1 ? items[0] : null;
  /** The corners of arrow-shaped labels cannot be rounded. */
  const radii = items.flatMap((item) => ("borderRadius" in item && !("direction" in item && item.direction !== "center") ? [item.borderRadius] : []));
  const sizes = items.map((item) => (item.kind === "symbol" ? symbolPreset(item) : "size" in item ? item.size : null));
  const levelUnit = channelUnits.get(commonValue(valuesOf("channel")) ?? "");
  const toggleSides = [
    { value: "left", label: commonValue(valuesOf("leftLabel")) || "Left" },
    { value: "right", label: commonValue(valuesOf("rightLabel")) || "Right" },
  ] as const;

  /** A label that is typed for the first time also becomes visible. */
  const setLabel = (label: string) => {
    const isFirst = label.trim() !== "" && items.every((item) => item.kind === "box" && !item.label && !item.showLabel);
    editor.edit(isFirst ? { label, showLabel: true } : { label });
  };

  return (
    <div className="flex flex-col gap-2 pt-2">
      <Heading>Label</Heading>
      <TextRow
        label="Text"
        values={valuesOf("label")}
        placeholder={single?.kind === "channel" || single?.kind === "chart" ? single.channel || nameOf(single) : undefined}
        onChange={setLabel}
      />
      {valuesOf("showLabel").length > 0 && <CheckboxRow label="Show" {...bind("showLabel")} />}
      {allHave("labelPosition") && <ChoiceRow label="Position" options={LABEL_POSITIONS} {...bind("labelPosition")} />}
      {allHave("labelSize") && (
        <ChoiceRow
          label="Size"
          options={SIZES}
          values={items.map(labelPreset)}
          onChange={(size) => editor.edit((item) => ({ labelSize: labelSizeFor(size, mediumLabelSize(item)) }))}
        />
      )}

      <Heading>Appearance</Heading>
      {allHave("fillColor") && <ColorRow label="Fill Color" fallback={COLORS.card} canClear={!items.every(hasCard)} {...bind("fillColor")} />}
      <ColorRow label="Stroke Color" fallback={COLORS.line} {...bind("strokeColor")} />
      <NumberRow
        label="Stroke Width"
        values={items.map((item) => (item.kind === "symbol" ? symbolStrokeWidth(item) : item.strokeWidth))}
        onChange={(strokeWidth) => editor.edit({ strokeWidth })}
      />
      {!hasConnections && radii.length > 0 && (
        <NumberRow label="Border Radius" values={radii} onChange={(borderRadius) => editor.edit({ borderRadius })} />
      )}

      {allAre("connection") ? (
        <>
          <Heading>Connection</Heading>
          <ChoiceRow label="Line Style" options={LINE_STYLES} {...bind("lineStyle")} />
          <ChoiceRow label="Arrows" options={ARROWS} {...bind("arrow")} />
        </>
      ) : (
        !hasConnections && (haveOwnSize || !items.some((item) => item.kind === "box")) && <Heading>Element</Heading>
      )}
      {haveOwnSize && (
        <>
          <NumberRow label="Width" fastStep={10} values={valuesOf("width")} onChange={(width) => editor.edit({ width })} />
          <NumberRow label="Height" fastStep={10} values={valuesOf("height")} onChange={(height) => editor.edit({ height })} />
        </>
      )}
      {items.every((item) => item.kind === "symbol" || hasCard(item)) && (
        <ChoiceRow label="Size" options={SIZES} values={sizes} onChange={(size) => editor.edit({ size })} />
      )}
      {allHave("direction") && <ChoiceRow label="Shape" options={LABEL_SHAPES} {...bind("direction")} />}
      {allHave("align") && <ChoiceRow label="Text Align" options={TEXT_ALIGNMENTS} {...bind("align")} />}
      {allAre("symbol") && (
        <>
          <NumberRow label="Rotation" unit="°" fastStep={15} {...bind("rotation")}>
            <RotateButton degrees={-90} editor={editor} />
            <RotateButton degrees={90} editor={editor} />
          </NumberRow>
          <CheckboxRow label="Flip H" {...bind("mirror")} />
        </>
      )}
      {items.every((item) => item.kind === "symbol" && isValve(item)) && <ChoiceRow label="State" options={VALVE_STATES} {...bind("valveState")} />}
      {allAre("toggle") && (
        <>
          <ChoiceRow label="State" options={toggleSides} {...bind("value")} />
          <TextRow label="Left" placeholder={toggleWidget.fields.leftLabel.fallback} {...bind("leftLabel")} />
          <TextRow label="Right" placeholder={toggleWidget.fields.rightLabel.fallback} {...bind("rightLabel")} />
        </>
      )}
      {allAre("sequence") && (
        <>
          <ChoiceRow label="State" options={SEQUENCE_STATES} {...bind("state")} />
          <TextRow label="Subtitle" placeholder={sequenceWidget.fields.subtitle.fallback} {...bind("subtitle")} />
        </>
      )}
      {allHave("channel") && (
        <>
          <Heading>Source</Heading>
          <Suspense>
            <ChannelRow editor={editor} widgets={items.filter((item) => "channel" in item)} />
          </Suspense>
          {allAre("box") && valuesOf("channel").some(Boolean) && (
            <>
              <ColorRow label="Level Color" fallback={COLORS.accent} {...bind("levelColor")} />
              <NumberRow label="Min" unit={levelUnit} fastStep={10} {...bind("minValue")} />
              <NumberRow label="Max" unit={levelUnit} fastStep={10} {...bind("maxValue")} />
            </>
          )}
          {allAre("chart") && (
            <>
              <ChoiceRow label="Time Range" options={RANGES} {...bind("timeRange")} />
              <Heading>Line</Heading>
              <ColorRow label="Line Color" fallback={chartWidget.fields.lineColor.fallback} {...bind("lineColor")} />
              <NumberRow label="Line Width" step={0.5} fastStep={2} {...bind("lineWidth")} />
              <ChoiceRow label="Curve" options={CURVES} {...bind("curve")} />
            </>
          )}
        </>
      )}
    </div>
  );
}

const Heading = ({ children }: { children: ReactNode }) => (
  <h3 className={cn(SECTION_HEADER, "mt-2 bg-surface-section/50 first:mt-0")}>{children}</h3>
);

function RotateButton({ degrees, editor }: { degrees: 90 | -90; editor: SchematicEditor }) {
  const label = `Rotate 90° ${degrees > 0 ? "clockwise" : "counterclockwise"}`;
  return (
    <IconButton
      icon={degrees > 0 ? RotateClockwise : RotateCounterclockwise}
      label={label}
      onClick={() => editor.rotateSelected(degrees)}
      className={cn(PANEL_FIELD, "text-neutral-300")}
    />
  );
}

/** Chooses the telemetry channel that value widgets, charts and boxes show. */
function ChannelRow({ editor, widgets }: { editor: SchematicEditor; widgets: readonly Extract<SchematicItem, { channel: string }>[] }) {
  const channels = useNodes("Channels").filter(isLeaf);
  const value = commonValue(widgets.map((widget) => widget.channel));
  const options: Option<string>[] = [
    { value: "", label: "None" },
    ...channels.map((channel) => ({ value: channelKey(channel), label: channel.name, icon: NODE_TYPES[channel.type].icon })),
  ];
  // The channel may have been archived since.
  if (value && !options.some((option) => option.value === value)) options.push({ value, label: value });

  const choose = (channel: string) => {
    const name = options.find((option) => option.value === channel)?.label;
    const isUntitled = widgets.length === 1 && widgets[0].kind === "channel" && ["", channelWidget.initial?.label].includes(widgets[0].label);
    editor.edit(channel && isUntitled ? { channel, label: name } : { channel });
  };
  return (
    <Row label="Channel">
      <SearchSelectControl label="Channel" options={options} value={value} onChange={choose} />
    </Row>
  );
}
