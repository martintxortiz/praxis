import { choice } from "../model/fields.ts";
import type { SizePreset } from "../model/style.ts";
import { textWidth } from "../model/text.ts";
import { cardFields, cardMetrics, cardTextFields, cardWidth, drawCard, gridHeight, keepAboveMinimum, scaled, textColorsOn, type CardShape } from "./card.ts";
import { commandFields, reportedState, toggleRequest } from "./command.ts";
import { defineWidget } from "./definition.ts";
import { activeRule, rulesField, withRule } from "./rules.ts";

const ACTUATIONS = ["toggle", "on", "off"] as const;
const ACTUATION_LABELS = { toggle: "Toggle", on: "Send TRUE", off: "Send FALSE" } as const;

export const buttonWidget = defineWidget({
  kind: "button",
  name: "Button",
  folder: "Controls",
  fields: { ...cardFields, ...cardTextFields, ...commandFields, actuation: choice(ACTUATIONS, "toggle"), ...rulesField },
  initial: { label: "Button", fitsGrid: true },

  contentSize(w) {
    const m = buttonMetrics(w.size);
    const min = minSizeOf(w);
    const texts = [w.label, ...w.rules.map((rule) => rule.text)];
    const width = Math.ceil(Math.max(...texts.map((text) => textWidth(text, m.textSize))));
    return { width: cardWidth(w, Math.max(min.width, m.padX * 2 + width + 2)), height: min.height };
  },

  minSize: minSizeOf,
  afterEdit: (before, after) => keepAboveMinimum(before, after, minSizeOf),

  draw(painter, widget, rect) {
    const w = withRule(widget);
    drawCard(painter, w, rect);
    const m = buttonMetrics(w.size);
    painter.text(activeRule(w)?.text || w.label, {
      x: rect.x + m.padX,
      y: rect.y + (rect.height - m.textSize) / 2,
      width: Math.max(0, rect.width - m.padX * 2),
      size: m.textSize,
      color: w.textColor ?? textColorsOn(w.fillColor).text,
      align: "center",
    });
  },

  controls(w, rect) {
    const send = w.actuation === "toggle" ? toggleRequest(w) : { command: w.command, value: w.actuation === "on" };
    return [{ label: ACTUATION_LABELS[w.actuation], isOn: reportedState(w), rect, send }];
  },
});

function buttonMetrics(size: SizePreset) {
  const { padX, padY } = cardMetrics(size);
  return { padX, padY, textSize: scaled(14, size, 9) };
}

function minSizeOf({ size, fitsGrid }: CardShape) {
  const m = buttonMetrics(size);
  return { width: scaled(64, size), height: fitsGrid ? gridHeight({ size }) : m.padY * 2 + m.textSize };
}
