import { parseNumber } from "../../../lib/values.ts";
import { shown } from "../../channels/shown.ts";
import { formatTelemetry, type TelemetryValue } from "../../channels/telemetry.ts";
import type { DataType } from "../../nodes/node.ts";
import { choice, color, list, readFields, text, type ValuesOf } from "../model/fields.ts";
import { STATE_COLORS } from "../model/style.ts";

const RULE_TESTS = ["above", "below", "equal"] as const;
export const MAX_RULES = 16;

// What a rule leaves empty stays as the widget has it.
const ruleFields = {
  test: choice(RULE_TESTS, "equal"),
  limit: text(),
  text: text(),
  textColor: color(null),
  fillColor: color(null),
  strokeColor: color(null),
  levelColor: color(null),
};
export type Rule = ValuesOf<typeof ruleFields>;

export const rulesField = { rules: list(ruleFields, MAX_RULES, []) };

interface Ruled {
  readonly channel: string;
  readonly rules: readonly Rule[];
}

const limitOf = ({ limit }: Rule) => parseNumber(limit) ?? NaN;

function matches(rule: Rule, value: TelemetryValue): boolean {
  if (value === null) return false;
  // Only numbers can be above or below a limit. Any other value is compared as text.
  if (typeof value !== "number") return formatTelemetry(value).toLowerCase() === rule.limit.trim().toLowerCase();
  const limit = limitOf(rule);
  return rule.test === "above" ? value > limit : rule.test === "below" ? value < limit : value === limit;
}

function isNarrower(rule: Rule, other: Rule): boolean {
  if (other.test === "equal") return false;
  if (rule.test === "equal") return true;
  if (rule.test !== other.test) return false;
  return rule.test === "above" ? limitOf(rule) > limitOf(other) : limitOf(rule) < limitOf(other);
}

// The narrowest rule wins, so 120 uses "above 100" and not "above 80", in whatever order they were added.
// ponytail: no dead band, so a noisy value at a limit alternates between two looks. Add a margin to the rule if that happens.
export function matchingRule(rules: readonly Rule[], value: TelemetryValue | undefined): Rule | undefined {
  if (value === undefined) return undefined;
  return rules
    .filter((rule) => matches(rule, value))
    .reduce<Rule | undefined>((best, rule) => (best && !isNarrower(rule, best) ? best : rule), undefined);
}

export const activeRule = ({ channel, rules }: Ruled) => (channel && rules.length > 0 ? matchingRule(rules, shown.latest(channel)) : undefined);

// The widget with the colors of the rule that its value matches.
export function withRule<W extends Ruled>(widget: W): W {
  const rule = activeRule(widget);
  return rule ? withColorsOf(rule, widget) : widget;
}

export function withColorsOf<W extends object>({ textColor, fillColor, strokeColor, levelColor }: Rule, widget: W): W {
  const changed = Object.entries({ textColor, fillColor, strokeColor, levelColor }).filter(([key, value]) => value !== null && key in widget);
  return { ...widget, ...Object.fromEntries(changed) };
}

// A new rule has a color, so that its effect is visible at once. A text starts with the value that the channel has now.
export function withNewRule(rules: readonly Rule[], type: DataType | null, value?: TelemetryValue): readonly Rule[] {
  if (rules.length >= MAX_RULES) return rules;
  const isNumber = type === "float" || type === "int";
  const isOn = type === "bool" && rules.every(({ limit }) => limit !== "TRUE");
  const now = typeof value === "string" && rules.every(({ limit }) => limit !== value) ? value : "";
  const limit = isNumber ? "0" : type === "bool" ? formatTelemetry(isOn) : now;
  return [...rules, readFields(ruleFields, { test: isNumber ? "above" : "equal", limit, fillColor: isOn ? STATE_COLORS.on : STATE_COLORS.off })];
}
