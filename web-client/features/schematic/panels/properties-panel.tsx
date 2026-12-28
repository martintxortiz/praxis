import type { JSX } from "@solidjs/web";
import { createMemo, For, Show, untrack } from "solid-js";
import { IconButton } from "@/components/ui/icon-button";
import { ArrowLeftIcon, ArrowsHorizontalIcon, ResetIcon, RotateClockwiseIcon, RotateCounterclockwiseIcon } from "@/components/ui/icons";
import { OverflowText } from "@/components/ui/overflow-text";
import { ScrollArea } from "@/components/ui/scroll-area";
import { PANEL_FIELD, SECTION_HEADER } from "@/components/ui/styles";
import { channelUnits } from "@/features/channels/units";
import { channelKey, isSwitch, readbackKey } from "@/features/nodes/node";
import { nodesOf } from "@/features/nodes/nodes";
import { cn } from "@/lib/cn";
import type { SchematicEditor } from "../editing/editor";
import { editorState } from "../editor-state";
import { connectionFields } from "../model/connection";
import { nameOf, type ItemPatch, type SchematicItem } from "../model/document";
import { COLORS } from "../model/style";
import { channelWidget } from "../widgets/channel";
import { defaultTitle } from "../widgets/chart";
import { labelFields } from "../widgets/outside-label";
import { sequenceWidget } from "../widgets/sequence";
import { isValve, symbolPreset, symbolStrokeWidth } from "../widgets/symbol";
import { toggleWidget } from "../widgets/toggle";
import { CurveSections } from "./curve-sections";
import { ChannelSelect } from "./channel-select";
import { CheckboxRow, ChoiceRow, ColorRow, NumberRow, TextRow, commonValue } from "./fields";
import {
  ACTUATIONS,
  ARROWS,
  LABEL_POSITIONS,
  LABEL_SHAPES,
  LINE_STYLES,
  RANGES,
  SEQUENCE_STATES,
  SIZES,
  TEXT_ALIGNMENTS,
  VALUE_SCALES,
  labelSizeFor,
} from "./options";

/** Edits what is selected on the workspace. */
export function PropertiesPanel(props: { editor: SchematicEditor }) {
  const editor = untrack(() => props.editor);
  const document = editorState(editor, (state) => state.document);
  const selectedIds = editorState(editor, (state) => state.selectedIds);
  const connections = createMemo(() => document().connections.filter(({ id }) => selectedIds().has(id)));
  const items = createMemo((): readonly SchematicItem[] => [...document().widgets.filter(({ id }) => selectedIds().has(id)), ...connections()]);
  return (
    <>
      <div class="flex shrink-0 items-center gap-1 px-1 pt-1 pb-px">
        <IconButton icon={ArrowLeftIcon} label="Back to assets" onClick={() => editor.closeProperties()} />
        <h2 class="min-w-0 flex-1 text-[13px] font-medium text-neutral-200">
          <OverflowText>{titleOf(items())}</OverflowText>
        </h2>
        <Show when={items().length === connections().length}>
          <div class="flex shrink-0 items-center gap-0.5">
            <IconButton icon={ArrowsHorizontalIcon} label="Reverse direction" onClick={() => editor.reverseSelected()} />
            <Show when={connections().some((connection) => connection.waypoints)}>
              <IconButton icon={ResetIcon} label="Reset path" onClick={() => editor.resetSelectedPaths()} />
            </Show>
          </div>
        </Show>
      </div>
      <ScrollArea class="px-3 pb-3">
        {/* A list of one, because a new key discards half-typed values when something else is selected. */}
        <For each={[items()]} keyed={(selected) => selected.map(({ id }) => id).join()}>
          {(selected) => <Properties editor={editor} items={selected()} />}
        </For>
      </ScrollArea>
    </>
  );
}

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
function Properties(props: { editor: SchematicEditor; items: readonly SchematicItem[] }) {
  type Key = keyof ItemPatch;
  type Value<K extends Key> = Exclude<ItemPatch[K], undefined>;

  const editor = untrack(() => props.editor);
  const valuesOf = <K extends Key>(key: K) => props.items.flatMap((item) => (key in item ? [(item as ItemPatch)[key] as Value<K>] : []));
  /** Connects a row to a property. */
  const bind = <K extends Key>(key: K) => ({
    get values() {
      return valuesOf(key);
    },
    onChange: (value: Value<K>) => editor.edit({ [key]: value }),
  });

  // What these say never changes, because the kind of an item does not, and another selection makes new rows.
  const allHave = (key: Key) => props.items.every((item) => key in item);
  const allAre = (kind: SchematicItem["kind"]) => props.items.every((item) => item.kind === kind);
  const hasCard = (item: SchematicItem) => "size" in item;
  const hasConnections = () => props.items.some((item) => item.kind === "connection");
  /** Tiles get their size from the layout of the grid. */
  const haveOwnSize = () => editor.type === "schematic" && props.items.every((item) => item.kind === "box" || item.kind === "chart");

  /** Every symbol has the properties for commands and channels, but only valves use them. */
  const usesChannels = createMemo(() => props.items.every((item) => "channel" in item && (item.kind !== "symbol" || isValve(item))));
  const hasChannel = createMemo(() => valuesOf("channel").some(Boolean));
  /** The corners of tiles and arrow-shaped labels cannot be rounded. */
  const radii = createMemo(() =>
    editor.type === "schematic"
      ? props.items.flatMap((item) => ("borderRadius" in item && !("direction" in item && item.direction !== "center") ? [item.borderRadius] : []))
      : [],
  );
  const labelPlaceholder = () => {
    const single = props.items.length === 1 ? props.items[0] : null;
    if (single?.kind === "channel") return single.channel || nameOf(single);
    return single?.kind === "chart" ? defaultTitle(single.curves) : undefined;
  };
  const levelUnit = () => channelUnits.get(commonValue(valuesOf("channel")) ?? "");
  const chartUnit = () => {
    const channels = valuesOf("curves").flatMap((curves) => curves.flatMap(({ channel }) => (channel ? [channel] : [])));
    return commonValue(channels.map((channel) => channelUnits.get(channel))) ?? "";
  };

  /** A label that is typed for the first time also becomes visible. */
  const setLabel = (label: string) => {
    const isFirst = label.trim() !== "" && props.items.every((item) => item.kind === "box" && !item.label && !item.showLabel);
    editor.edit(isFirst ? { label, showLabel: true } : { label });
  };

  const StaleRow = () => (
    <Show when={hasChannel()}>
      <NumberRow label="Stale after" unit="s" fastStep={10} {...bind("staleAfter")} />
    </Show>
  );

  return (
    <div class="flex flex-col gap-2 pt-2">
      <Heading>Label</Heading>
      <TextRow label="Text" values={valuesOf("label")} placeholder={labelPlaceholder()} onChange={setLabel} />
      <Show when={valuesOf("showLabel").length > 0}>
        <CheckboxRow label="Show" {...bind("showLabel")} />
      </Show>
      <Show when={allHave("labelPosition")}>
        <ChoiceRow label="Position" options={LABEL_POSITIONS} {...bind("labelPosition")} />
      </Show>
      <Show when={allHave("labelSize")}>
        <ChoiceRow
          label="Size"
          options={SIZES}
          values={props.items.map(labelPreset)}
          onChange={(size) => editor.edit((item) => ({ labelSize: labelSizeFor(size, mediumLabelSize(item)) }))}
        />
      </Show>

      <Heading>Appearance</Heading>
      <Show when={allHave("fillColor")}>
        <ColorRow label="Fill color" fallback={COLORS.card} canClear={!props.items.every(hasCard)} {...bind("fillColor")} />
      </Show>
      <ColorRow label="Stroke color" fallback={COLORS.line} {...bind("strokeColor")} />
      <NumberRow
        label="Stroke width"
        values={props.items.map((item) => (item.kind === "symbol" ? symbolStrokeWidth(item) : item.strokeWidth))}
        onChange={(strokeWidth) => editor.edit({ strokeWidth })}
      />
      <Show when={!hasConnections() && radii().length > 0}>
        <NumberRow label="Border radius" values={radii()} onChange={(borderRadius) => editor.edit({ borderRadius })} />
      </Show>

      <Show when={allAre("connection")}>
        <Heading>Connection</Heading>
        <ChoiceRow label="Line style" options={LINE_STYLES} {...bind("lineStyle")} />
        <ChoiceRow label="Arrows" options={ARROWS} {...bind("arrow")} />
      </Show>
      <Show when={!hasConnections() && (haveOwnSize() || !props.items.some((item) => item.kind === "box"))}>
        <Heading>Element</Heading>
      </Show>
      <Show when={haveOwnSize()}>
        <NumberRow label="Width" fastStep={10} values={valuesOf("width")} onChange={(width) => editor.edit({ width })} />
        <NumberRow label="Height" fastStep={10} values={valuesOf("height")} onChange={(height) => editor.edit({ height })} />
      </Show>
      <Show when={props.items.every((item) => item.kind === "symbol" || hasCard(item))}>
        <ChoiceRow
          label="Size"
          options={SIZES}
          values={props.items.map((item) => (item.kind === "symbol" ? symbolPreset(item) : "size" in item ? item.size : null))}
          onChange={(size) => editor.edit({ size })}
        />
      </Show>
      <Show when={allHave("direction")}>
        <ChoiceRow label="Shape" options={LABEL_SHAPES} {...bind("direction")} />
      </Show>
      <Show when={allHave("align")}>
        <ChoiceRow label="Text align" options={TEXT_ALIGNMENTS} {...bind("align")} />
      </Show>
      <Show when={allAre("symbol")}>
        <NumberRow label="Rotation" unit="°" fastStep={15} {...bind("rotation")}>
          <RotateButton degrees={-90} editor={editor} />
          <RotateButton degrees={90} editor={editor} />
        </NumberRow>
        <CheckboxRow label="Mirror" {...bind("mirror")} />
      </Show>
      <Show when={allAre("toggle")}>
        <TextRow label="Left" placeholder={toggleWidget.fields.leftLabel.fallback} {...bind("leftLabel")} />
        <TextRow label="Right" placeholder={toggleWidget.fields.rightLabel.fallback} {...bind("rightLabel")} />
      </Show>
      <Show when={allAre("sequence")}>
        <ChoiceRow label="State" options={SEQUENCE_STATES} {...bind("state")} />
        <TextRow label="Subtitle" placeholder={sequenceWidget.fields.subtitle.fallback} {...bind("subtitle")} />
      </Show>
      <Show when={allAre("chart")}>
        <ChoiceRow label="Time range" options={RANGES} {...bind("timeRange")} />
        <ChoiceRow label="Scale" options={VALUE_SCALES} {...bind("valueScale")} />
        <Show when={commonValue(valuesOf("valueScale")) === "fixed"}>
          <NumberRow label="Min" unit={chartUnit()} fastStep={10} {...bind("minValue")} />
          <NumberRow label="Max" unit={chartUnit()} fastStep={10} {...bind("maxValue")} />
        </Show>
        <CheckboxRow label="Legend" {...bind("showLegend")} />
        <CurveSections editor={editor} charts={props.items.filter((item) => item.kind === "chart")} />
      </Show>
      <Show when={usesChannels() && allHave("command")}>
        <Heading>Command</Heading>
        <CommandRows editor={editor} widgets={props.items.filter((item) => "command" in item)} />
        <StaleRow />
        <Show when={allHave("actuation")}>
          <ChoiceRow label="Sends" options={ACTUATIONS} {...bind("actuation")} />
        </Show>
      </Show>
      <Show when={usesChannels() && !allHave("command")}>
        <Heading>Source</Heading>
        <ChannelRow editor={editor} widgets={props.items.filter((item) => "channel" in item)} />
        <StaleRow />
        <Show when={allAre("box") && hasChannel()}>
          <ColorRow label="Level color" fallback={COLORS.accent} {...bind("levelColor")} />
          <NumberRow label="Min" unit={levelUnit()} fastStep={10} {...bind("minValue")} />
          <NumberRow label="Max" unit={levelUnit()} fastStep={10} {...bind("maxValue")} />
        </Show>
      </Show>
    </div>
  );
}

const Heading = (props: { children: JSX.Element }) => <h3 class={cn(SECTION_HEADER, "mt-2 bg-surface-section/50 first:mt-0")}>{props.children}</h3>;

const RotateButton = (props: { degrees: 90 | -90; editor: SchematicEditor }) => (
  <IconButton
    icon={props.degrees > 0 ? RotateClockwiseIcon : RotateCounterclockwiseIcon}
    label={`Rotate 90° ${props.degrees > 0 ? "clockwise" : "counterclockwise"}`}
    onClick={() => props.editor.rotateSelected(props.degrees)}
    class={cn(PANEL_FIELD, "text-neutral-300")}
  />
);

/** Chooses the telemetry channel that value widgets and boxes show. */
function ChannelRow(props: { editor: SchematicEditor; widgets: readonly Extract<SchematicItem, { channel: string }>[] }) {
  const choose = (channel: string) => {
    const [widget, ...others] = props.widgets;
    const name = nodesOf("Channels").find((other) => channelKey(other) === channel)?.name;
    const isUntitled = others.length === 0 && widget.kind === "channel" && ["", channelWidget.initial?.label].includes(widget.label);
    props.editor.edit(channel && isUntitled ? { channel, label: name } : { channel });
  };
  return <ChannelSelect label="Channel" channels={nodesOf("Channels")} values={props.widgets.map((widget) => widget.channel)} onChange={choose} />;
}

/** Chooses the command that a control sends, and the channel that reports what came of it. */
function CommandRows(props: { editor: SchematicEditor; widgets: readonly Extract<SchematicItem, { command: string }>[] }) {
  /** Another command also changes another state, so the old one must not stay. */
  const choose = (command: string) => props.editor.edit({ command, channel: readbackKey(nodesOf("Channels"), { key: command }) ?? "" });
  return (
    <>
      <ChannelSelect
        label="Command"
        channels={nodesOf("Channels").filter(isSwitch)}
        values={props.widgets.map((widget) => widget.command)}
        onChange={choose}
      />
      <ChannelSelect
        label="State"
        channels={nodesOf("Channels").filter((channel) => channel.type !== "COMMAND" && channel.dataType === "bool")}
        values={props.widgets.map((widget) => widget.channel)}
        onChange={(channel) => props.editor.edit({ channel })}
      />
    </>
  );
}
