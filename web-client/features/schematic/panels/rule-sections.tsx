import { createMemo, Show } from "solid-js";
import { SegmentedControl } from "@/components/ui/form-controls";
import { telemetry } from "@/features/channels/telemetry";
import { channelTypes, channelUnits } from "@/features/channels/units";
import { parseNumber, roundTo } from "@/lib/values";
import type { SchematicItem } from "../model/document";
import { follow } from "@/lib/follow";
import { readTheme, subscribeTheme } from "@/lib/theme";
import { COLORS } from "../model/style";
import { cardFill, strokeOf, textOn } from "../widgets/card";
import { MAX_RULES, withColorsOf, withNewRule, type Rule } from "../widgets/rules";
import { ChoiceRow, ColorRow, NumberRow, TextRow, commonValue } from "./fields";
import { ListSections, type Section } from "./list-sections";
import { RULE_TESTS, SWITCH_STATES } from "./options";

type RuledItem = Extract<SchematicItem, { rules: unknown }>;

const NO_CHANGE = "No change";
// Shapes with corners have a border, and symbols are drawn with lines.
export const strokeName = (kinds: readonly SchematicItem["kind"][]) =>
  kinds.some((kind) => kind === "symbol" || kind === "connection") ? "Line" : "Border";
const hasVisibleStroke = (widget: RuledItem) => widget.kind !== "toggle" && widget.strokeWidth !== 0;

// The rules that change the look of a widget with the value of its channel. A rule reads as a sentence: when the value is this, show that.
export function RuleSections(props: {
  isOpen: boolean;
  onToggle: () => void;
  onOpen: () => void;
  widgets: readonly RuledItem[];
  values: readonly (readonly Rule[])[];
  onChange: (values: readonly (readonly Rule[])[]) => void;
}) {
  // Widgets with different channels share the controls when their channels have the same type.
  const channels = createMemo(() => props.widgets.flatMap(({ channel }) => channel || []));
  const type = () => commonValue(channels().map(channelTypes.get)) ?? null;
  const unit = () => commonValue(channels().map(channelUnits.get)) ?? "";
  const isNumber = () => type() === "float" || type() === "int";
  const allHave = (key: string) => props.widgets.every((widget) => key in widget);
  const hasStroke = () => props.widgets.some(hasVisibleStroke);

  const nameOf = ({ test, limit }: Rule) => {
    if (!limit) return "";
    const sign = isNumber() ? RULE_TESTS.find(({ value }) => value === test)?.shortLabel : "is";
    return ["Value", sign, limit, unit()].filter(Boolean).join(" ");
  };

  const Condition = (own: { section: Section<Rule> }) => (
    <Show when={type() !== "bool"} fallback={<ChoiceRow label="When value is" options={SWITCH_STATES} {...own.section.bind("limit")} />}>
      <Show when={isNumber()} fallback={<TextRow label="When value is" placeholder="Type a value" {...own.section.bindEach("limit")} />}>
        <NumberRow
          label="When value"
          unit={unit()}
          fastStep={10}
          values={own.section.items.map(({ limit }) => parseNumber(limit) ?? 0)}
          onChange={(limits) => own.section.bindEach("limit").onChange(limits.map((limit) => String(roundTo(limit, 6))))}
          lead={
            <div class="w-15 shrink-0">
              <SegmentedControl
                label="Condition"
                options={RULE_TESTS}
                value={commonValue(own.section.items.map(({ test }) => test))}
                onChange={(test) => own.section.edit({ test })}
              />
            </div>
          }
        />
      </Show>
    </Show>
  );

  return (
    <ListSections
      heading="Rules"
      itemName="Rule"
      isOpen={props.isOpen}
      onToggle={props.onToggle}
      onOpen={props.onOpen}
      min={0}
      max={type() === "bool" ? SWITCH_STATES.length : MAX_RULES}
      values={props.values}
      onChange={props.onChange}
      withNew={(rules, index) => withNewRule(rules, type(), telemetry.latest(props.widgets[index].channel))}
      nameOf={nameOf}
      actions={(section) => <RulePreview widget={props.widgets[0]} rule={section.items[0]} value={isNumber() ? "00.0" : section.items[0].limit} />}
    >
      {(section) => (
        <>
          <Condition section={section} />
          <Show when={allHave("textColor")}>
            <TextRow
              label="Show text"
              placeholder={props.widgets.every(({ kind }) => kind === "channel") ? "The value" : NO_CHANGE}
              {...section.bindEach("text")}
            />
            <ColorRow label="Text color" fallback={COLORS.text} canClear emptyText={NO_CHANGE} {...section.bindEach("textColor")} />
          </Show>
          <ColorRow label="Fill color" fallback={COLORS.card} canClear emptyText={NO_CHANGE} {...section.bindEach("fillColor")} />
          <Show when={hasStroke()}>
            <ColorRow label={`${strokeName(props.widgets.map(({ kind }) => kind))} color`} fallback={COLORS.line} canClear emptyText={NO_CHANGE} {...section.bindEach("strokeColor")} />
          </Show>
          <Show when={allHave("levelColor")}>
            <ColorRow label="Level color" fallback={COLORS.accent} canClear emptyText={NO_CHANGE} {...section.bindEach("levelColor")} />
          </Show>
        </>
      )}
    </ListSections>
  );
}

// What the rule makes of the widget. The canvas shows it only while the value matches.
function RulePreview(props: { widget: RuledItem; rule: Rule; value: string }) {
  const theme = follow(subscribeTheme, readTheme);
  const look = createMemo(() => (theme(), withColorsOf(props.rule, props.widget)));
  const fill = () => ("levelColor" in look() ? props.rule.levelColor : null) ?? look().fillColor;
  const text = () => ("textColor" in props.widget ? props.rule.text || (props.widget.kind === "channel" ? props.value : props.widget.label) : "");
  const textColor = () => {
    const shownLook = look();
    return textOn("textColor" in shownLook ? shownLook.textColor : null, fill() ?? COLORS.card);
  };
  return (
    <span
      aria-hidden="true"
      class="mx-1 h-5 max-w-24 min-w-5 shrink-0 truncate rounded-[2px] px-1.5 font-mono text-[11px] leading-5"
      style={{
        "background-color": cardFill(fill() ?? "transparent"),
        color: textColor(),
        "box-shadow": hasVisibleStroke(props.widget) ? `inset 0 0 0 1px ${strokeOf(look())}` : undefined,
      }}
    >
      {text()}
    </span>
  );
}
