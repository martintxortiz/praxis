import { choice, text } from "../model/fields.ts";
import { pointInRect, type Rect } from "../model/geometry.ts";
import { COLORS, type SizePreset } from "../model/style.ts";
import { textWidth } from "../model/text.ts";
import { cardMetrics, drawCard, keepAboveMinimum, scaled, titledCardFields } from "./card.ts";
import { defineWidget } from "./definition.ts";

const TOGGLE_SIDES = ["left", "right"] as const;
export const TOGGLE_ACTIVE_COLOR = "#383838";
const TRACK_COLOR = "#151515";

/** Two-position switch. Clicking a side selects it. */
export const toggleWidget = defineWidget({
  kind: "toggle",
  name: "Toggle",
  folder: "Controls",
  fields: {
    ...titledCardFields,
    leftLabel: text("ENABLED"),
    rightLabel: text("DISABLED"),
    value: choice(TOGGLE_SIDES, "right"),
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
    painter.fillRect(w.value === "left" ? left : right, radius, TOGGLE_ACTIVE_COLOR);
    for (const [side, half, label] of [
      ["left", left, w.leftLabel],
      ["right", right, w.rightLabel],
    ] as const) {
      painter.text(label, {
        x: half.x + m.optionPad / 2,
        y: half.y + (half.height - m.optionSize) / 2,
        width: Math.max(0, half.width - m.optionPad),
        size: m.optionSize,
        color: side === w.value ? COLORS.text : COLORS.muted,
        align: "center",
      });
    }
  },

  click(w, rect, point) {
    const { left, right } = toggleLayout(w, rect);
    if (pointInRect(point, left)) return { value: "left" };
    return pointInRect(point, right) ? { value: "right" } : null;
  },
});

interface ToggleShape {
  readonly size: SizePreset;
  readonly showLabel: boolean;
}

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

function toggleLayout({ size, showLabel }: ToggleShape, rect: Rect) {
  const m = toggleMetrics(size);
  const top = m.padY + m.titleHeight + m.gap;
  const track = showLabel
    ? { x: rect.x + m.padX, y: rect.y + top, width: Math.max(0, rect.width - m.padX * 2), height: Math.max(0, rect.height - top - m.padY) }
    : rect;
  const left = { ...track, width: track.width / 2 };
  return { track, left, right: { ...left, x: track.x + left.width } };
}
