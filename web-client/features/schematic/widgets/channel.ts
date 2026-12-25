import { formatTelemetry, telemetry } from "../../channels/telemetry.ts";
import { channelUnits } from "../../channels/units.ts";
import { choice, number, text } from "../model/fields.ts";
import { COLORS } from "../model/style.ts";
import { fontMetrics, textWidth, truncate } from "../model/text.ts";
import { cardMetrics, drawCard, keepAboveMinimum, titledCardFields, titledMinSize } from "./card.ts";
import { defineWidget } from "./definition.ts";

export const TEXT_ALIGNMENTS = ["left", "center", "right"] as const;

/** Live value of a telemetry channel. */
export const channelWidget = defineWidget({
  kind: "channel",
  name: "Value",
  folder: "Telemetry",
  fields: {
    ...titledCardFields,
    channel: text(),
    align: choice(TEXT_ALIGNMENTS, "left"),
    precision: number(1, [0, 20]),
  },
  initial: { label: "Value" },

  contentSize(w) {
    const m = cardMetrics(w.size);
    const min = titledMinSize(w);
    const titleWidth = w.showLabel ? textWidth(titleOf(w), m.titleSize) : 0;
    const unit = channelUnits.get(w.channel);
    const valueWidth = textWidth(valueOf(w), m.textSize) + (unit ? m.gap + textWidth(unit, m.unitSize) : 0);
    const width = Math.ceil(Math.max(titleWidth, valueWidth)) + 2 + m.padX * 2;
    return { width: Math.max(min.width, width), height: min.height };
  },

  minSize: titledMinSize,
  afterEdit: (before, after) => keepAboveMinimum(before, after, titledMinSize(after)),

  draw(painter, w, rect) {
    drawCard(painter, w, rect);
    const m = cardMetrics(w.size);
    const x = rect.x + m.padX;
    const width = Math.max(0, rect.width - m.padX * 2);
    if (w.showLabel) {
      painter.text(titleOf(w), { x, y: rect.y + m.padY, width, size: m.titleSize, color: COLORS.title, align: w.align });
    }

    // The value and its unit are aligned together, as one row on a shared baseline.
    const y = w.showLabel ? rect.y + m.padY + m.titleHeight + m.gap : rect.y + (rect.height - m.textHeight) / 2;
    const unit = channelUnits.get(w.channel);
    const unitWidth = Math.ceil(textWidth(unit, m.unitSize));
    const value = truncate(valueOf(w), unit ? width - unitWidth - 2 - m.gap : width, m.textSize);
    const valueWidth = Math.ceil(textWidth(value, m.textSize));
    const room = Math.max(0, width - valueWidth - (unit ? m.gap + unitWidth : 0));
    const rowX = x + (w.align === "center" ? room / 2 : w.align === "right" ? room : 0);
    const baselineShift = fontMetrics(m.textSize).baseline - fontMetrics(m.unitSize).baseline;
    painter.text(value, { x: rowX, y, width: valueWidth, size: m.textSize, color: COLORS.text });
    painter.text(unit, { x: rowX + valueWidth + m.gap, y: y + baselineShift, width: unitWidth, size: m.unitSize, color: COLORS.muted });
  },
});

interface Reading {
  readonly label: string;
  readonly channel: string;
  readonly precision: number;
}

const titleOf = (w: Reading) => w.label || w.channel || "Value";
const valueOf = (w: Reading) => formatTelemetry(w.channel ? telemetry.latest(w.channel) : undefined, w.precision);
