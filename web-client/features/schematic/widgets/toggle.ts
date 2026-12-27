import { text } from "../model/fields.ts";
import type { Rect } from "../model/geometry.ts";
import { COLORS, type SizePreset } from "../model/style.ts";
import { textWidth } from "../model/text.ts";
import { cardMetrics, drawCard, keepAboveMinimum, scaled, titledCardFields } from "./card.ts";
import { commandFields, reportedState } from "./command.ts";
import { defineWidget } from "./definition.ts";

export const TOGGLE_ACTIVE_COLOR = "#383838";
const TRACK_COLOR = "#151515";

/** Two-position switch: left sends TRUE and right sends FALSE. Lights the side that is reported, or neither when that is unknown. */
export const toggleWidget = defineWidget({
  kind: "toggle",
  name: "Toggle",
  folder: "Controls",
  fields: {
    ...titledCardFields,
    ...commandFields,
    leftLabel: text("ENABLED"),
    rightLabel: text("DISABLED"),
  },
  initial: { label: "Toggle" },

  contentSize(w) {
    const m = toggleMetrics(w.size);
    const optionWidth = Math.ceil(Math.max(textWidth(w.leftLabel, m.optionSize), textWidth(w.rightLabel, m.optionSize)));
    const track = Math.max(m.minHalfWidth, optionWidth + m.optionPad * 2) * 2;
    if (!w.showLabel) return { width: track, height: m.trackHeight };
    const title = Math.ceil(textWidth(w.label, m.titleSize)) + 2;
    return { width: Math.max(track, title) + m.padX * 2, height: m.titledHeight };
  },

  minSize: minSizeOf,
  afterEdit: (before, after) => keepAboveMinimum(before, after, minSizeOf(after)),

  draw(painter, w, rect) {
    drawCard(painter, w, rect);
    const m = toggleMetrics(w.size);
    const { track, left, right } = toggleLayout(w, rect);
    if (w.showLabel) {
      painter.text(w.label, { x: track.x, y: rect.y + m.padY, width: track.width, size: m.titleSize, color: COLORS.title });
    }
    if (track.width <= 0 || track.height <= 0) return;

    const radius = Math.min(w.borderRadius, track.height / 2);
    if (w.showLabel) painter.fillRect(track, radius, TRACK_COLOR);
    const state = reportedState(w);
    for (const [value, half, label] of [
      [true, left, w.leftLabel],
      [false, right, w.rightLabel],
    ] as const) {
      if (value === state) painter.fillRect(half, radius, TOGGLE_ACTIVE_COLOR);
      painter.text(label, {
        x: half.x + m.optionPad / 2,
        y: half.y + (half.height - m.optionSize) / 2,
        width: Math.max(0, half.width - m.optionPad),
        size: m.optionSize,
        color: value === state ? COLORS.text : COLORS.muted,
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

interface ToggleShape {
  readonly size: SizePreset;
  readonly showLabel: boolean;
}

/** Every distance and text size, in canvas units. */
function toggleMetrics(size: SizePreset) {
  const { titleSize, titleHeight } = cardMetrics(size);
  const padX = scaled(7, size, 4);
  const padY = scaled(6, size, 4);
  const gap = scaled(4, size, 3);
  const trackHeight = scaled(22, size, 16);
  return {
    padX,
    padY,
    gap,
    trackHeight,
    titleSize,
    titleHeight,
    optionSize: scaled(13, size, 8),
    optionPad: scaled(7, size, 4),
    minHalfWidth: scaled(36, size, 28),
    titledHeight: padY * 2 + titleHeight + gap + trackHeight,
  };
}

function minSizeOf({ size, showLabel }: ToggleShape) {
  const m = toggleMetrics(size);
  return showLabel ? { width: m.minHalfWidth * 2 + m.padX * 2, height: m.titledHeight } : { width: m.minHalfWidth * 2, height: m.trackHeight };
}

/** Where the track and its two halves are. Without a title, the track fills the widget. */
function toggleLayout({ size, showLabel }: ToggleShape, rect: Rect) {
  const m = toggleMetrics(size);
  const top = m.padY + m.titleHeight + m.gap;
  const track = showLabel
    ? { x: rect.x + m.padX, y: rect.y + top, width: Math.max(0, rect.width - m.padX * 2), height: Math.max(0, rect.height - top - m.padY) }
    : rect;
  const left = { ...track, width: track.width / 2 };
  return { track, left, right: { ...left, x: track.x + left.width } };
}
