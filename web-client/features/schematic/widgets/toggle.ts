import { text } from "../model/fields.ts";
import type { Rect } from "../model/geometry.ts";
import { textWidth } from "../model/text.ts";
import { canvasColors } from "../model/style.ts";
import { cardMetrics, cardWidth, colorsOn, drawCard, gridHeight, keepAboveMinimum, scaled, titledCardFields, type TitledCardShape } from "./card.ts";
import { commandFields, reportedState } from "./command.ts";
import { defineWidget } from "./definition.ts";
import { activeRule, rulesField } from "./rules.ts";

export const toggleWidget = defineWidget({
  kind: "toggle",
  name: "Toggle",
  folder: "Controls",
  fields: {
    ...titledCardFields,
    ...commandFields,
    leftLabel: text("ENABLED"),
    rightLabel: text("DISABLED"),
    ...rulesField,
  },
  initial: { label: "Toggle", fitsGrid: true },

  contentSize(w) {
    const m = toggleMetrics(w);
    const { height } = minSizeOf(w);
    const optionWidth = Math.ceil(Math.max(textWidth(w.leftLabel, m.optionSize), textWidth(w.rightLabel, m.optionSize)));
    const track = Math.max(m.minHalfWidth, optionWidth + m.optionPad * 2) * 2;
    if (!w.showLabel) return { width: cardWidth(w, track), height };
    const title = Math.ceil(textWidth(w.label, m.titleSize)) + 2;
    return { width: cardWidth(w, Math.max(track, title) + m.padX * 2), height };
  },

  minSize: minSizeOf,
  afterEdit: (before, after) => keepAboveMinimum(before, after, minSizeOf),

  draw(painter, w, rect) {
    const colors = canvasColors();
    const onFill = colorsOn(w.fillColor);
    drawCard(painter, w, rect);
    const m = toggleMetrics(w);
    const { track, left, right } = toggleLayout(w, rect);
    if (w.showLabel) {
      painter.text(w.label, { x: track.x, y: rect.y + m.padY, width: track.width, size: m.titleSize, color: onFill.title });
    }
    if (track.width <= 0 || track.height <= 0) return;

    const radius = Math.min(w.borderRadius, track.height / 2);
    if (w.showLabel) painter.fillRect(track, radius, colors.track);
    const state = reportedState(w);
    // A rule colors the half that is on, because that half shows the state.
    const activeColor = activeRule(w)?.fillColor;
    for (const [value, half, label] of [
      [true, left, w.leftLabel],
      [false, right, w.rightLabel],
    ] as const) {
      if (value === state) painter.fillRect(half, radius, activeColor ?? colors.toggleActive);
      painter.text(label, {
        x: half.x + m.optionPad / 2,
        y: half.y + (half.height - m.optionSize) / 2,
        width: Math.max(0, half.width - m.optionPad),
        size: m.optionSize,
        color: value !== state ? (w.showLabel ? colors : onFill).muted : activeColor ? colorsOn(activeColor).text : colors.text,
        align: "center",
      });
    }
  },

  controls(w, rect) {
    const { left, right } = toggleLayout(w, rect);
    const state = reportedState(w);
    return [
      { label: w.leftLabel, isOn: state, rect: left, send: { command: w.command, value: true } },
      { label: w.rightLabel, isOn: state === undefined ? undefined : !state, rect: right, send: { command: w.command, value: false } },
    ];
  },
});

function toggleMetrics({ size, fitsGrid }: TitledCardShape) {
  const { titleSize, titleHeight } = cardMetrics(size);
  const padX = scaled(7, size, 4);
  const padY = scaled(6, size, 4);
  const gap = scaled(4, size, 3);
  const trackHeight = scaled(22, size, 16);
  return {
    padX,
    padY,
    gap,
    titleSize,
    titleHeight,
    optionSize: scaled(13, size, 8),
    optionPad: scaled(7, size, 4),
    minHalfWidth: scaled(36, size, 28),
    compactHeight: fitsGrid ? gridHeight({ size }) : trackHeight,
    titledHeight: fitsGrid ? gridHeight({ size, showLabel: true }) : padY * 2 + titleHeight + gap + trackHeight,
  };
}

function minSizeOf(w: TitledCardShape) {
  const m = toggleMetrics(w);
  return w.showLabel ? { width: m.minHalfWidth * 2 + m.padX * 2, height: m.titledHeight } : { width: m.minHalfWidth * 2, height: m.compactHeight };
}

function toggleLayout(w: TitledCardShape, rect: Rect) {
  const m = toggleMetrics(w);
  const top = m.padY + m.titleHeight + m.gap;
  const track = w.showLabel
    ? { x: rect.x + m.padX, y: rect.y + top, width: Math.max(0, rect.width - m.padX * 2), height: Math.max(0, rect.height - top - m.padY) }
    : rect;
  const left = { ...track, width: track.width / 2 };
  return { track, left, right: { ...left, x: track.x + left.width } };
}
