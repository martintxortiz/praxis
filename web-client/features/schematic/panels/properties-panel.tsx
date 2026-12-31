import type { JSX } from "@solidjs/web";
import { createMemo, For, Show, untrack } from "solid-js";
import { IconButton } from "@/components/ui/icon-button";
import { FieldRow } from "@/components/ui/form-controls";
import type { IconShape } from "@/components/ui/icon";
import {
  AlignBottomIcon,
  AlignCenterIcon,
  AlignLeftIcon,
  AlignMiddleIcon,
  AlignRightIcon,
  AlignTopIcon,
  ArrowLeftIcon,
  CollapseAllIcon,
  DistributeHorizontalIcon,
  DistributeVerticalIcon,
  FlipHorizontalIcon,
  FlipVerticalIcon,
  ResetIcon,
  RotateClockwiseIcon,
  RotateCounterclockwiseIcon,
} from "@/components/ui/icons";
import { OverflowText } from "@/components/ui/overflow-text";
import { PaddedScrollArea } from "@/components/ui/scroll-area";
import { PANEL_FIELD } from "@/components/ui/styles";
import { channelUnits } from "@/features/channels/units";
import { channelKey, isSwitch, readbackKey } from "@/features/nodes/node";
import { nodesOf } from "@/features/nodes/nodes";
import { cn } from "@/lib/cn";
import { follow } from "@/lib/follow";
import { readStored, subscribeStored, writeStored } from "@/lib/storage";
import { toggled } from "@/lib/values";
import { canTurn } from "../editing/arrange";
import type { SchematicEditor } from "../editing/editor";
import { editorState } from "../editor-state";
import { connectionFields } from "../model/connection";
import { nameOf, type ItemPatch, type SchematicItem } from "../model/document";
import type { Axis } from "../model/geometry";
import { COLORS } from "../model/style";
import { channelWidget } from "../widgets/channel";
import { defaultTitle } from "../widgets/chart";
import type { TimeWindow } from "../widgets/chart-time";
import { labelFields } from "../widgets/outside-label";
import type { Widget } from "../widgets/registry";
import { sequenceWidget } from "../widgets/sequence";
import { isValve, symbolPreset, symbolStrokeWidth } from "../widgets/symbol";
import { toggleWidget } from "../widgets/toggle";
import { CurveSections } from "./curve-sections";
import { ChannelSelect } from "./channel-select";
import { PropertySection } from "./property-section";
import { RuleSections, strokeName } from "./rule-sections";
import { AutoNumberRow, CheckboxRow, ChoiceRow, ColorRow, NumberRow, TextRow, commonValue } from "./fields";
import {
  ACTUATIONS,
  ARROWS,
  LABEL_POSITIONS,
  LABEL_SHAPES,
  LEGEND_POSITIONS,
  LINE_STYLES,
  SEQUENCE_STATES,
  SIZES,
  TEXT_ALIGNMENTS,
  labelSizeFor,
} from "./options";
import { TimeAxisRows } from "./time-axis-rows";

const COLLAPSED_KEY = "praxis:properties-collapsed";
const readCollapsed = (raw: unknown): ReadonlySet<string> =>
  new Set(Array.isArray(raw) ? raw.filter((item): item is string => typeof item === "string") : []);
const saveCollapsed = (closed: ReadonlySet<string>) => void writeStored(COLLAPSED_KEY, [...closed]);

// Opens the section with the label of a widget, so that its field can take the focus.
export function openLabelSection() {
  const closed = readCollapsed(readStored(COLLAPSED_KEY));
  const next = new Set([...closed].filter((name) => name !== "Label" && name !== "General"));
  if (next.size < closed.size) saveCollapsed(next);
}

// Every selection has its sections in this order: what it is called, what it shows, how it looks and where it is.
type SectionName = "Label" | "General" | "Legend" | "X-axis" | "Y-axis" | "Series" | "Data" | "Level" | "Appearance" | "Rules" | "Layout";

const sendsCommand = (item: SchematicItem) => "command" in item && (item.kind !== "symbol" || isValve(item));

function sectionsOf(editor: SchematicEditor, items: readonly SchematicItem[]): readonly SectionName[] {
  const allAre = (kind: SchematicItem["kind"]) => items.every((item) => item.kind === kind);
  const allHave = (key: keyof ItemPatch) => items.every((item) => key in item);
  const widgets = items.filter((item) => item.kind !== "connection");
  const hasChannel = items.some((item) => "channel" in item && item.channel !== "");
  const isShown: Record<SectionName, boolean> = {
    Label: !allAre("chart"),
    General: allAre("chart"),
    Legend: allAre("chart"),
    "X-axis": allAre("chart"),
    "Y-axis": allAre("chart"),
    Series: allAre("chart"),
    Data: allHave("channel") || allAre("sequence"),
    Level: allAre("box") && hasChannel,
    Appearance: true,
    Rules: allHave("rules") && hasChannel,
    // A grid arranges its widgets by itself.
    Layout: editor.type === "schematic" && (widgets.length === items.length || canTurn(widgets)),
  };
  return (Object.keys(isShown) as SectionName[]).filter((name) => isShown[name]);
}

export function PropertiesPanel(props: { editor: SchematicEditor }) {
  const editor = untrack(() => props.editor);
  const document = editorState(editor, (state) => state.document);
  const selectedIds = editorState(editor, (state) => state.selectedIds);
  const connections = createMemo(() => document().connections.filter(({ id }) => selectedIds().has(id)));
  const items = createMemo((): readonly SchematicItem[] => [...document().widgets.filter(({ id }) => selectedIds().has(id)), ...connections()]);
  const closedSections = follow(
    (listener) => subscribeStored(COLLAPSED_KEY, listener),
    () => readCollapsed(readStored(COLLAPSED_KEY)),
  );
  const visibleSections = createMemo(() => sectionsOf(editor, items()));
  const hasOpenSection = () => visibleSections().some((name) => !closedSections().has(name));

  const toggleSection = (name: string) => saveCollapsed(toggled(closedSections(), name));
  const openSection = (name: string) => {
    if (closedSections().has(name)) toggleSection(name);
  };
  const toggleAll = () => {
    const visible = visibleSections();
    const next = new Set(closedSections());
    if (hasOpenSection()) {
      for (const name of visible) next.add(name);
    } else {
      for (const name of visible) next.delete(name);
    }
    saveCollapsed(next);
  };

  return (
    <>
      <div class="flex shrink-0 items-center gap-1 px-1 pt-1 pb-px">
        <IconButton icon={ArrowLeftIcon} label="Back to assets" onClick={() => editor.closeProperties()} />
        <h2 class="min-w-0 flex-1 text-[13px] font-medium text-neutral-200">
          <OverflowText>{titleOf(items())}</OverflowText>
        </h2>
        <Show when={items().length === connections().length && connections().some((connection) => connection.waypoints)}>
          <IconButton icon={ResetIcon} label="Reset path" onClick={() => editor.resetSelectedPaths()} />
        </Show>
        <IconButton icon={CollapseAllIcon} label={hasOpenSection() ? "Collapse all" : "Expand all"} onClick={toggleAll} />
      </div>
      <PaddedScrollArea class="pt-px pb-2 pl-1" right="0.5rem">
        <For each={[items()]} keyed={(selected) => selected.map(({ id }) => id).join()}>
          {(selected) => (
            <Properties
              editor={editor}
              items={selected()}
              sections={visibleSections()}
              closedSections={closedSections()}
              onToggleSection={toggleSection}
              onOpenSection={openSection}
            />
          )}
        </For>
      </PaddedScrollArea>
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

const timeWindowOf = ({ timeWindow, timeRange, playhead, startTime, endTime }: TimeWindow): TimeWindow => ({
  timeWindow,
  timeRange,
  playhead,
  startTime,
  endTime,
});

const mediumLabelSize = (item: SchematicItem) => (item.kind === "connection" ? connectionFields : labelFields).labelSize.fallback;

const labelPreset = (item: SchematicItem) =>
  SIZES.find(({ value }) => "labelSize" in item && item.labelSize === labelSizeFor(value, mediumLabelSize(item)))?.value ?? null;

function Properties(props: {
  editor: SchematicEditor;
  items: readonly SchematicItem[];
  sections: readonly SectionName[];
  closedSections: ReadonlySet<string>;
  onToggleSection: (name: string) => void;
  onOpenSection: (name: string) => void;
}) {
  type Key = keyof ItemPatch;
  type Value<K extends Key> = Exclude<ItemPatch[K], undefined>;

  const editor = untrack(() => props.editor);
  const valuesOf = <K extends Key>(key: K) => props.items.flatMap((item) => (key in item ? [(item as ItemPatch)[key] as Value<K>] : []));
  const bind = <K extends Key>(key: K) => ({
    get values() {
      return valuesOf(key);
    },
    onChange: (value: Value<K>) => editor.edit({ [key]: value }),
  });
  const editEach = (items: readonly SchematicItem[], patches: readonly ItemPatch[]) => {
    const patchOf = new Map(items.map(({ id }, index) => [id, patches[index]]));
    editor.edit((item) => patchOf.get(item.id) ?? {}, new Set(patchOf.keys()));
  };
  const editKey = <K extends Key>(items: readonly SchematicItem[], key: K, values: readonly Value<K>[]) =>
    editEach(
      items,
      values.map((value) => ({ [key]: value })),
    );
  const bindEach = <K extends Key>(key: K) => ({
    get values() {
      return valuesOf(key);
    },
    onChange: (values: readonly Value<K>[]) => editKey(props.items.filter((item) => key in item), key, values),
  });

  const allHave = (key: Key) => props.items.every((item) => key in item);
  const allAre = (kind: SchematicItem["kind"]) => props.items.every((item) => item.kind === kind);
  const haveSize = () => props.items.every((item) => "size" in item);
  const hasConnections = () => widgets().length < props.items.length;
  const sendsCommands = () => props.items.every(sendsCommand);
  const hasChannel = createMemo(() => valuesOf("channel").some(Boolean));
  const rounded = createMemo(() =>
    editor.type === "schematic"
      ? props.items.flatMap((item) => ("borderRadius" in item && !("direction" in item && item.direction !== "center") ? [item] : []))
      : [],
  );
  const widgets = createMemo(() => props.items.flatMap((item) => (item.kind === "connection" ? [] : [item])));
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

  const setLabels = (labels: readonly string[]) => {
    const isFirst = labels.every((label) => label.trim()) && props.items.every((item) => item.kind === "box" && !item.label && !item.showLabel);
    editEach(
      props.items,
      props.items.map((item, index) => ({ label: labels[index], ...(item.kind === "box" && { showLabel: isFirst || item.showLabel }) })),
    );
  };

  const isSectionOpen = (name: SectionName) => !props.closedSections.has(name);
  const listProps = (name: SectionName) => ({
    get isOpen() {
      return isSectionOpen(name);
    },
    onToggle: () => props.onToggleSection(name),
    onOpen: () => props.onOpenSection(name),
  });
  const Section = (own: { name: SectionName; children: JSX.Element }) => (
    <Show when={props.sections.includes(own.name)}>
      <PropertySection title={own.name} isOpen={isSectionOpen(own.name)} onToggle={() => props.onToggleSection(own.name)}>
        {own.children}
      </PropertySection>
    </Show>
  );
  const SizeRow = (own: { label: string }) => (
    <ChoiceRow
      label={own.label}
      options={SIZES}
      values={props.items.map((item) => (item.kind === "symbol" ? symbolPreset(item) : "size" in item ? item.size : null))}
      onChange={(size) => editor.edit({ size })}
    />
  );
  const stroke = () => strokeName(props.items.map(({ kind }) => kind));

  return (
    <div class="flex flex-col gap-px [&_.grid>label]:text-neutral-400">
      <Section name="General">
        <TextRow isLabelField label="Title" values={valuesOf("label")} placeholder={labelPlaceholder()} onChange={setLabels} />
        <CheckboxRow label="Show title" {...bind("showLabel")} />
        {/* A fixed chart always shows its own time. */}
        <Show when={!valuesOf("timeWindow").includes("fixed")}>
          <CheckboxRow
            label="Sync charts"
            values={valuesOf("hasFixedTime").map((isAlone) => !isAlone)}
            onChange={(isSynced) => editor.edit({ hasFixedTime: !isSynced })}
          />
        </Show>
      </Section>

      <Section name="Legend">
        <CheckboxRow label="Show legend" {...bind("showLegend")} />
        <CheckboxRow label="Show values" {...bind("showValues")} />
        <ChoiceRow label="Position" options={LEGEND_POSITIONS} {...bind("legendPosition")} />
      </Section>

      <Section name="X-axis">
        <TimeAxisRows
          values={props.items.flatMap((item) => (item.kind === "chart" ? [timeWindowOf(item)] : []))}
          onChange={(windows) => editEach(props.items, windows)}
        />
      </Section>

      <Section name="Y-axis">
        <AutoNumberRow label="Min" unit={chartUnit()} {...bindEach("yMin")} />
        <AutoNumberRow label="Max" unit={chartUnit()} {...bindEach("yMax")} />
      </Section>

      <Show when={props.sections.includes("Series")}>
        <CurveSections {...listProps("Series")} {...bindEach("curves")} />
      </Show>

      <Section name="Label">
        <TextRow isLabelField label="Text" values={valuesOf("label")} placeholder={labelPlaceholder()} onChange={setLabels} />
        <Show when={allAre("sequence")}>
          <TextRow label="Subtitle" placeholder={sequenceWidget.fields.subtitle.fallback} {...bindEach("subtitle")} />
        </Show>
        <Show when={valuesOf("showLabel").length > 0}>
          <CheckboxRow label={allAre("sequence") ? "Show subtitle" : "Show"} {...bind("showLabel")} />
        </Show>
        <Show when={allAre("toggle")}>
          <TextRow label="TRUE text" placeholder={toggleWidget.fields.leftLabel.fallback} {...bindEach("leftLabel")} />
          <TextRow label="FALSE text" placeholder={toggleWidget.fields.rightLabel.fallback} {...bindEach("rightLabel")} />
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
      </Section>

      <Section name="Data">
        <Show when={allAre("sequence")}>
          <ChoiceRow label="State" options={SEQUENCE_STATES} {...bind("state")} />
        </Show>
        <Show when={allHave("channel")}>
          <Show when={sendsCommands()} fallback={<ChannelRow editor={editor} widgets={props.items.filter((item) => "channel" in item)} />}>
            <CommandRows editor={editor} widgets={props.items.filter((item) => "command" in item)} />
          </Show>
        </Show>
        <Show when={allHave("actuation")}>
          <ChoiceRow label="Sends" options={ACTUATIONS} {...bind("actuation")} />
        </Show>
        <Show when={allHave("precision")}>
          <NumberRow label="Decimals" unit="" {...bindEach("precision")} />
        </Show>
        <Show when={hasChannel()}>
          <NumberRow label="Stale after" unit="s" fastStep={10} {...bindEach("staleAfter")} />
        </Show>
      </Section>

      <Section name="Level">
        <NumberRow label="Min" unit={levelUnit()} fastStep={10} {...bindEach("minValue")} />
        <NumberRow label="Max" unit={levelUnit()} fastStep={10} {...bindEach("maxValue")} />
        <ColorRow label="Color" fallback={COLORS.accent} {...bindEach("levelColor")} />
      </Section>

      <Section name="Appearance">
        <Show when={allHave("fillColor")}>
          <ColorRow label="Fill color" fallback={COLORS.card} canClear={!haveSize()} {...bindEach("fillColor")} />
        </Show>
        <Show when={allHave("textColor")}>
          <ColorRow label="Text color" fallback={COLORS.text} canClear emptyText="Auto" {...bindEach("textColor")} />
        </Show>
        <Show when={allAre("chart")}>
          <SizeRow label="Text size" />
        </Show>
        <Show when={allHave("align")}>
          <ChoiceRow label="Text align" options={TEXT_ALIGNMENTS} {...bind("align")} />
        </Show>
        <Show when={allHave("direction")}>
          <ChoiceRow label="Shape" options={LABEL_SHAPES} {...bind("direction")} />
        </Show>
        <ColorRow label={`${stroke()} color`} fallback={COLORS.line} {...bindEach("strokeColor")} />
        <NumberRow
          label={`${stroke()} width`}
          values={props.items.map((item) => (item.kind === "symbol" ? symbolStrokeWidth(item) : item.strokeWidth))}
          onChange={(widths) => editKey(props.items, "strokeWidth", widths)}
        />
        <Show when={!hasConnections() && rounded().length > 0}>
          <NumberRow
            label="Border radius"
            values={rounded().map(({ borderRadius }) => borderRadius)}
            onChange={(radii) => editKey(rounded(), "borderRadius", radii)}
          />
        </Show>
        <Show when={allAre("connection")}>
          <ChoiceRow label="Line style" options={LINE_STYLES} {...bind("lineStyle")} />
          <ChoiceRow label="Arrows" options={ARROWS} {...bind("arrow")} />
        </Show>
      </Section>

      <Show when={props.sections.includes("Rules")}>
        <RuleSections {...listProps("Rules")} widgets={props.items.filter((item) => "rules" in item)} {...bindEach("rules")} />
      </Show>

      <Section name="Layout">
        <Show when={!hasConnections()}>
          <PositionRow axis="x" editor={editor} widgets={widgets()} />
          <PositionRow axis="y" editor={editor} widgets={widgets()} />
        </Show>
        <Show when={props.items.every((item) => item.kind === "box" || item.kind === "chart")}>
          <NumberRow label="Width" fastStep={10} {...bindEach("width")} />
          <NumberRow label="Height" fastStep={10} {...bindEach("height")} />
        </Show>
        <Show when={props.items.every((item) => item.kind === "symbol" || ("size" in item && item.kind !== "chart"))}>
          <SizeRow label="Size" />
        </Show>
        <Show when={allAre("symbol")}>
          <NumberRow label="Rotation" unit="°" fastStep={15} {...bindEach("rotation")}>
            <ActionButton
              icon={RotateCounterclockwiseIcon}
              label="Rotate 90° counterclockwise"
              onClick={() => editor.turnSelected("counterclockwise")}
            />
            <ActionButton icon={RotateClockwiseIcon} label="Rotate 90° clockwise" onClick={() => editor.turnSelected("clockwise")} />
          </NumberRow>
        </Show>
        <Show when={canTurn(widgets())}>
          <ArrangeRows editor={editor} count={widgets().length} />
        </Show>
      </Section>
    </div>
  );
}

const PositionRow = (props: { axis: Axis; editor: SchematicEditor; widgets: readonly Widget[] }) => (
  <NumberRow
    label={props.axis.toUpperCase()}
    fastStep={10}
    values={props.widgets.map((widget) => widget[props.axis])}
    onChange={(positions) => props.editor.place(props.axis, new Map(props.widgets.map(({ id }, index) => [id, positions[index]])))}
  />
);

const ActionButton = (props: { icon: IconShape; label: string; onClick: () => void }) => (
  <IconButton icon={props.icon} label={props.label} onClick={() => props.onClick()} class={cn(PANEL_FIELD, "text-neutral-300")} />
);

const ALIGNMENTS = [
  { axis: "x", alignment: "start", label: "Align left", icon: AlignLeftIcon },
  { axis: "x", alignment: "center", label: "Align center", icon: AlignCenterIcon },
  { axis: "x", alignment: "end", label: "Align right", icon: AlignRightIcon },
  { axis: "y", alignment: "start", label: "Align top", icon: AlignTopIcon },
  { axis: "y", alignment: "center", label: "Align middle", icon: AlignMiddleIcon },
  { axis: "y", alignment: "end", label: "Align bottom", icon: AlignBottomIcon },
] as const;

function ArrangeRows(props: { editor: SchematicEditor; count: number }) {
  const editor = untrack(() => props.editor);
  return (
    <>
      <ActionRow label="Flip">
        <ActionButton icon={FlipHorizontalIcon} label="Flip horizontal" onClick={() => editor.turnSelected("flipHorizontal")} />
        <ActionButton icon={FlipVerticalIcon} label="Flip vertical" onClick={() => editor.turnSelected("flipVertical")} />
      </ActionRow>
      <Show when={props.count > 1}>
        <ActionRow label="Align">
          <For each={ALIGNMENTS}>
            {({ axis, alignment, label, icon }) => <ActionButton icon={icon} label={label} onClick={() => editor.alignSelected(axis, alignment)} />}
          </For>
        </ActionRow>
      </Show>
      <Show when={props.count > 2}>
        <ActionRow label="Distribute">
          <ActionButton icon={DistributeHorizontalIcon} label="Distribute horizontally" onClick={() => editor.distributeSelected("x")} />
          <ActionButton icon={DistributeVerticalIcon} label="Distribute vertically" onClick={() => editor.distributeSelected("y")} />
        </ActionRow>
      </Show>
    </>
  );
}

const ActionRow = (props: { label: string; children: JSX.Element }) => (
  <FieldRow label={props.label}>
    <div role="group" aria-label={props.label} class="flex gap-0.5">
      {props.children}
    </div>
  </FieldRow>
);

function ChannelRow(props: { editor: SchematicEditor; widgets: readonly Extract<SchematicItem, { channel: string }>[] }) {
  const choose = (channel: string) => {
    const [widget, ...others] = props.widgets;
    const name = nodesOf("Channels").find((other) => channelKey(other) === channel)?.name;
    const isUntitled = others.length === 0 && widget.kind === "channel" && ["", channelWidget.initial?.label].includes(widget.label);
    props.editor.edit(channel && isUntitled ? { channel, label: name } : { channel });
  };
  return <ChannelSelect label="Channel" channels={nodesOf("Channels")} values={props.widgets.map((widget) => widget.channel)} onChange={choose} />;
}

function CommandRows(props: { editor: SchematicEditor; widgets: readonly Extract<SchematicItem, { command: string }>[] }) {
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
