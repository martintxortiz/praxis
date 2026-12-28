import { choice } from "../model/fields.ts";
import { canvasColors, type SizePreset } from "../model/style.ts";
import { textWidth } from "../model/text.ts";
import { cardFields, cardMetrics, drawCard, keepAboveMinimum, scaled } from "./card.ts";
import { commandFields, reportedState, toggleRequest } from "./command.ts";
import { defineWidget } from "./definition.ts";

/** What pressing the button sends: the opposite of the reported state, or always the same value. */
export const ACTUATIONS = ["toggle", "on", "off"] as const;
const ACTUATION_LABELS = { toggle: "Toggle", on: "Send TRUE", off: "Send FALSE" } as const;

/** Sends a command. It does not show the state, which only decides what "toggle" sends. */
export const buttonWidget = defineWidget({
  kind: "button",
  name: "Button",
  folder: "Controls",
  fields: { ...cardFields, ...commandFields, actuation: choice(ACTUATIONS, "toggle") },
  initial: { label: "Button" },

  contentSize(w) {
    const m = buttonMetrics(w.size);
    const min = minSizeOf(w);
    return { width: Math.max(min.width, m.padX * 2 + Math.ceil(textWidth(w.label, m.textSize)) + 2), height: min.height };
  },

  minSize: minSizeOf,
  afterEdit: (before, after) => keepAboveMinimum(before, after, minSizeOf(after)),

  draw(painter, w, rect) {
    drawCard(painter, w, rect);
    const m = buttonMetrics(w.size);
    painter.text(w.label, {
      x: rect.x + m.padX,
      y: rect.y + (rect.height - m.textSize) / 2,
      width: Math.max(0, rect.width - m.padX * 2),
      size: m.textSize,
      color: canvasColors().text,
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

function minSizeOf({ size }: { readonly size: SizePreset }) {
  const m = buttonMetrics(size);
  return { width: scaled(64, size), height: m.padY * 2 + m.textSize };
}
