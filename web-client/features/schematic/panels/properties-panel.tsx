"use client";

import { ArrowLeft, ArrowsHorizontal, Reset, RotateClockwise, RotateCounterclockwise } from "@carbon/icons-react";
import { Suspense, memo, useDeferredValue, useId, type ReactNode } from "react";
import { FieldRow, SearchSelectControl, type Option } from "@/components/ui/form-controls";
import { IconButton } from "@/components/ui/icon-button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { PANEL_FIELD, SECTION_HEADER } from "@/components/ui/styles";
import { channelUnits } from "@/features/channels/units";
import { channelKey, isLeaf, isSwitch, readbackKey, type Node } from "@/features/nodes/node";
import { NODE_TYPES } from "@/features/nodes/node-trees";
import { useNodes } from "@/features/nodes/nodes-context";
import { cn } from "@/lib/cn";
import type { EditorState, SchematicEditor } from "../editing/editor";
import { connectionFields } from "../model/connection";
import { nameOf, type ItemPatch, type SchematicItem } from "../model/document";
import { COLORS } from "../model/style";
import { channelWidget } from "../widgets/channel";
import { chartWidget } from "../widgets/chart";
import { labelFields } from "../widgets/outside-label";
import { sequenceWidget } from "../widgets/sequence";
import { isValve, symbolPreset, symbolStrokeWidth } from "../widgets/symbol";
import { toggleWidget } from "../widgets/toggle";
import { useEditorState } from "../use-editor-state";
import { CheckboxRow, ChoiceRow, ColorRow, NumberRow, TextRow, commonValue } from "./fields";
import {
  ACTUATIONS,
  ARROWS,
  CURVES,
  LABEL_POSITIONS,
  LABEL_SHAPES,
  LINE_STYLES,
  RANGES,
  SEQUENCE_STATES,
  SIZES,
  TEXT_ALIGNMENTS,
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
        <h2 className="min-w-0 flex-1 truncate text-[13px] font-medium text-neutral-200">{titleOf(items)}</h2>
        {widgets.length === 0 && (
          <div className="flex shrink-0 items-center gap-0.5">
            <IconButton icon={ArrowsHorizontal} label="Reverse direction" onClick={() => editor.reverseSelected()} />
            {connections.some((connection) => connection.waypoints) && (
              <IconButton icon={Reset} label="Reset path" onClick={() => editor.resetSelectedPaths()} />
            )}
          </div>
        )}
      </div>
      <ScrollArea className="px-3 pb-3">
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
  return isNamed ? `${items.length} ${name}s` : `${items.length} selected`;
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
  /** Every symbol has the properties for commands and channels, but only valves use them. */
  const usesChannels = items.every((item) => "channel" in item && (item.kind !== "symbol" || isValve(item)));
  const single = items.length === 1 ? items[0] : null;
  /** The corners of arrow-shaped labels cannot be rounded. */
  const radii = items.flatMap((item) => ("borderRadius" in item && !("direction" in item && item.direction !== "center") ? [item.borderRadius] : []));
  const sizes = items.map((item) => (item.kind === "symbol" ? symbolPreset(item) : "size" in item ? item.size : null));
  const staleRow = valuesOf("channel").some(Boolean) && <NumberRow label="Stale after" unit="s" fastStep={10} {...bind("staleAfter")} />;
  const levelUnit = channelUnits.get(commonValue(valuesOf("channel")) ?? "");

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
      {allHave("fillColor") && <ColorRow label="Fill color" fallback={COLORS.card} canClear={!items.every(hasCard)} {...bind("fillColor")} />}
      <ColorRow label="Stroke color" fallback={COLORS.line} {...bind("strokeColor")} />
      <NumberRow
        label="Stroke width"
        values={items.map((item) => (item.kind === "symbol" ? symbolStrokeWidth(item) : item.strokeWidth))}
        onChange={(strokeWidth) => editor.edit({ strokeWidth })}
      />
      {!hasConnections && radii.length > 0 && (
        <NumberRow label="Border radius" values={radii} onChange={(borderRadius) => editor.edit({ borderRadius })} />
      )}

      {allAre("connection") ? (
        <>
          <Heading>Connection</Heading>
          <ChoiceRow label="Line style" options={LINE_STYLES} {...bind("lineStyle")} />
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
      {allHave("align") && <ChoiceRow label="Text align" options={TEXT_ALIGNMENTS} {...bind("align")} />}
      {allAre("symbol") && (
        <>
          <NumberRow label="Rotation" unit="°" fastStep={15} {...bind("rotation")}>
            <RotateButton degrees={-90} editor={editor} />
            <RotateButton degrees={90} editor={editor} />
          </NumberRow>
          <CheckboxRow label="Mirror" {...bind("mirror")} />
        </>
      )}
      {allAre("toggle") && (
        <>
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
      {usesChannels && allHave("command") && (
        <>
          <Heading>Command</Heading>
          <Suspense>
            <CommandRows editor={editor} widgets={items.filter((item) => "command" in item)} />
          </Suspense>
          {staleRow}
          {allHave("actuation") && <ChoiceRow label="Sends" options={ACTUATIONS} {...bind("actuation")} />}
        </>
      )}
      {usesChannels && !allHave("command") && (
        <>
          <Heading>Source</Heading>
          <Suspense>
            <ChannelRow editor={editor} widgets={items.filter((item) => "channel" in item)} />
          </Suspense>
          {staleRow}
          {allAre("box") && valuesOf("channel").some(Boolean) && (
            <>
              <ColorRow label="Level color" fallback={COLORS.accent} {...bind("levelColor")} />
              <NumberRow label="Min" unit={levelUnit} fastStep={10} {...bind("minValue")} />
              <NumberRow label="Max" unit={levelUnit} fastStep={10} {...bind("maxValue")} />
            </>
          )}
          {allAre("chart") && (
            <>
              <ChoiceRow label="Time range" options={RANGES} {...bind("timeRange")} />
              <Heading>Line</Heading>
              <ColorRow label="Line color" fallback={chartWidget.fields.lineColor.fallback} {...bind("lineColor")} />
              <NumberRow label="Line width" step={0.5} fastStep={2} {...bind("lineWidth")} />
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
  const channels = useNodes("Channels");
  const choose = (channel: string) => {
    const name = channels.find((other) => channelKey(other) === channel)?.name;
    const isUntitled = widgets.length === 1 && widgets[0].kind === "channel" && ["", channelWidget.initial?.label].includes(widgets[0].label);
    editor.edit(channel && isUntitled ? { channel, label: name } : { channel });
  };
  return <ChannelSelect label="Channel" channels={channels} values={widgets.map((widget) => widget.channel)} onChange={choose} />;
}

/** Chooses the command that a control sends, and the channel that reports what came of it. */
function CommandRows({ editor, widgets }: { editor: SchematicEditor; widgets: readonly Extract<SchematicItem, { command: string }>[] }) {
  const channels = useNodes("Channels");
  /** Another command also changes another state, so the old one must not stay. */
  const choose = (command: string) => editor.edit({ command, channel: readbackKey(channels, { key: command }) ?? "" });
  return (
    <>
      <ChannelSelect label="Command" channels={channels.filter(isSwitch)} values={widgets.map((widget) => widget.command)} onChange={choose} />
      <ChannelSelect
        label="State"
        channels={channels.filter((channel) => channel.type !== "COMMAND" && channel.dataType === "bool")}
        values={widgets.map((widget) => widget.channel)}
        onChange={(channel) => editor.edit({ channel })}
      />
    </>
  );
}

function ChannelSelect({
  label,
  channels,
  values,
  onChange,
}: {
  label: string;
  channels: readonly Node<"Channels">[];
  values: readonly string[];
  onChange: (channel: string) => void;
}) {
  const id = useId();
  const value = commonValue(values);
  const options: Option<string>[] = [
    { value: "", label: "None" },
    ...channels.filter(isLeaf).map((channel) => ({
      value: channelKey(channel),
      label: channel.type === "COMMAND" && !channel.hasDevice ? `${channel.name} (no device)` : channel.name,
      icon: NODE_TYPES[channel.type].icon,
    })),
  ];
  // The channel may have been archived since.
  if (value && !options.some((option) => option.value === value)) options.push({ value, label: value });

  return (
    <FieldRow label={label} id={id}>
      <SearchSelectControl id={id} label={label} options={options} value={value} onChange={onChange} />
    </FieldRow>
  );
}
