import { shown } from "../../channels/shown.ts";
import { formatTelemetry } from "../../channels/telemetry.ts";
import { channelUnits } from "../../channels/units.ts";
import { choice, number } from "../model/fields.ts";
import { LIMITS } from "../model/style.ts";
import { fontMetrics, textWidth, truncate } from "../model/text.ts";
import { cardMetrics, cardTextFields, cardWidth, colorsOn, drawCard, keepAboveMinimum, textOn, titledCardFields, titledMinSize } from "./card.ts";
import { defineWidget } from "./definition.ts";
import { activeRule, rulesField, withRule } from "./rules.ts";
import { sourceFields } from "./source.ts";

const TEXT_ALIGNMENTS = ["left", "center", "right"] as const;

export const channelWidget = defineWidget({
  kind: "channel",
  name: "Value",
  folder: "Telemetry",
  fields: {
    ...titledCardFields,
    ...cardTextFields,
    ...sourceFields,
    align: choice(TEXT_ALIGNMENTS, "left"),
    precision: number(1, LIMITS.precision),
    ...rulesField,
  },
  initial: { label: "Value", fitsGrid: true },

  contentSize(w) {
    const m = cardMetrics(w.size, w.fitsGrid);
    const min = titledMinSize(w);
    const titleWidth = w.showLabel ? textWidth(titleOf(w), m.titleSize) : 0;
    const unit = channelUnits.get(w.channel);
    const valueWidth = textWidth(roomFor(w), m.textSize) + (unit ? m.gap + textWidth(unit, m.unitSize) : 0);
    const ruleWidths = w.rules.map(({ text }) => textWidth(text, m.textSize));
    const width = Math.ceil(Math.max(titleWidth, valueWidth, ...ruleWidths)) + 2 + m.padX * 2;
    return { width: cardWidth(w, Math.max(min.width, width)), height: min.height };
  },

  minSize: titledMinSize,
  afterEdit: (before, after) => keepAboveMinimum(before, after, titledMinSize),

  draw(painter, widget, rect) {
    const w = withRule(widget);
    const ruleText = activeRule(w)?.text;
    const colors = colorsOn(w.fillColor);
    drawCard(painter, w, rect);
    const m = cardMetrics(w.size, w.fitsGrid);
    const x = rect.x + m.padX;
    const width = Math.max(0, rect.width - m.padX * 2);
    if (w.showLabel) {
      painter.text(titleOf(w), { x, y: rect.y + m.padY, width, size: m.titleSize, color: colors.title, align: w.align });
    }

    const y = w.showLabel ? rect.y + m.padY + m.titleHeight + m.gap : rect.y + (rect.height - m.textHeight) / 2;
    const unit = ruleText ? "" : channelUnits.get(w.channel);
    const unitWidth = Math.ceil(textWidth(unit, m.unitSize));
    const value = truncate(ruleText || channelReading(w), unit ? width - unitWidth - 2 - m.gap : width, m.textSize);
    const valueWidth = Math.ceil(textWidth(value, m.textSize));
    const room = Math.max(0, width - valueWidth - (unit ? m.gap + unitWidth : 0));
    const rowX = x + (w.align === "center" ? room / 2 : w.align === "right" ? room : 0);
    const baselineShift = fontMetrics(m.textSize).baseline - fontMetrics(m.unitSize).baseline;
    painter.text(value, { x: rowX, y, width: valueWidth, size: m.textSize, color: textOn(w.textColor, w.fillColor) });
    painter.text(unit, { x: rowX + valueWidth + m.gap, y: y + baselineShift, width: unitWidth, size: m.unitSize, color: colors.muted });
  },
});

interface Reading {
  readonly label: string;
  readonly channel: string;
  readonly precision: number;
}

const KEEP_WIDTH_MS = 10_000;
const widest = new Map<string, { readonly text: string; readonly shownAt: number }>();

function roomFor(w: Reading): string {
  const key = `${w.channel} ${w.precision}`;
  const text = channelReading(w);
  const now = Date.now();
  const kept = widest.get(key);
  if (kept && kept.text.length > text.length && now - kept.shownAt < KEEP_WIDTH_MS) return kept.text;
  widest.set(key, { text, shownAt: now });
  return text;
}

const titleOf = (w: Reading) => w.label || w.channel || "Value";

export function channelReading(w: Reading): string {
  return formatTelemetry(w.channel ? shown.latest(w.channel) : undefined, w.precision);
}
