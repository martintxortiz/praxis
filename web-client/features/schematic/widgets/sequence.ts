import { readableOn } from "../../../lib/color.ts";
import { choice, text } from "../model/fields.ts";
import { centerOf, type Point, type Rect } from "../model/geometry.ts";
import { HALF_STEP, upToStep } from "../model/steps.ts";
import { canvasColors, type SizePreset } from "../model/style.ts";
import { fontMetrics, textWidth, truncate } from "../model/text.ts";
import { cardMetrics, cardWidth, colorsOn, drawCard, gridHeight, keepAboveMinimum, scaled, titledCardFields, type TitledCardShape } from "./card.ts";
import { defineWidget } from "./definition.ts";
import type { Painter } from "./painter.ts";

const SEQUENCE_STATES = ["paused", "running", "stopped"] as const;
type SequenceState = (typeof SEQUENCE_STATES)[number];

export const SEQUENCE_COLORS: Record<SequenceState, string> = { paused: "#d97706", running: "#4caf50", stopped: "#f84d4d" };
const STATE_LABELS: Record<SequenceState, string> = { paused: "Pause", running: "Run", stopped: "Stop" };

export const sequenceWidget = defineWidget({
  kind: "sequence",
  name: "Sequence",
  folder: "Controls",
  fields: {
    ...titledCardFields,
    label: text("SEQUENCE"),
    subtitle: text("system"),
    state: choice(SEQUENCE_STATES, "stopped"),
  },
  initial: { fitsGrid: true },

  contentSize(w) {
    const m = sequenceMetrics(w.size);
    const name = m.linkSize + m.linkGap + Math.ceil(textWidth(w.label, m.nameSize)) + 2;
    const subtitle = w.showLabel ? Math.ceil(textWidth(w.subtitle, m.subtitleSize)) + 2 : 0;
    const min = minSizeOf(w);
    return {
      width: cardWidth(w, Math.max(min.width, m.padX * 2 + Math.max(name, subtitle) + m.controlsGap + m.controlsWidth)),
      height: min.height,
    };
  },

  minSize: minSizeOf,
  afterEdit: (before, after) => keepAboveMinimum(before, after, minSizeOf),

  draw(painter, w, rect) {
    const colors = colorsOn(w.fillColor);
    drawCard(painter, w, rect);
    const m = sequenceMetrics(w.size);
    const buttons = buttonRects(w.size, rect);
    const x = rect.x + m.padX;
    const width = Math.max(0, buttons[0].rect.x - x - m.controlsGap);

    const subtitle = w.showLabel ? truncate(w.subtitle, width, m.subtitleSize) : "";
    const subtitleHeight = subtitle && painter.canRead(m.subtitleSize) ? m.subtitleHeight + m.rowGap : 0;
    const top = rect.y + (rect.height - subtitleHeight - m.nameHeight) / 2;
    if (subtitleHeight) painter.text(subtitle, { x, y: top, width, size: m.subtitleSize, color: colors.title });

    const nameY = top + subtitleHeight;
    const iconSpace = m.linkSize + m.linkGap;
    const hasIcon = width >= iconSpace + 6;
    if (hasIcon && painter.canRead(m.nameSize)) {
      const baseline = nameY + fontMetrics(m.nameSize).baseline;
      drawLinkIcon(painter, { x: x + m.linkSize / 2, y: baseline - m.nameSize * 0.36 }, m.linkSize, colors.title);
    }
    painter.text(w.label, {
      x: hasIcon ? x + iconSpace : x,
      y: nameY,
      width: hasIcon ? width - iconSpace : width,
      size: m.nameSize,
      color: colors.text,
    });

    for (const button of buttons) {
      const isActive = button.state === w.state;
      painter.fillRect(button.rect, Math.min(w.borderRadius, button.rect.width / 2), isActive ? SEQUENCE_COLORS[button.state] : colors.sequenceIdle);
      drawButtonIcon(painter, button.state, button.rect, isActive ? readableOn(SEQUENCE_COLORS[button.state]) : canvasColors().muted);
    }
  },

  controls: (w, rect) =>
    buttonRects(w.size, rect).map(({ state, rect }) => ({ label: STATE_LABELS[state], isOn: state === w.state, rect, change: { state } })),
});

function sequenceMetrics(size: SizePreset) {
  const { titleSize, titleHeight } = cardMetrics(size);
  const nameSize = scaled(14, size, 10);
  const buttonSize = scaled(24, size, 18);
  const buttonGap = scaled(4, size, 3);
  return {
    padX: scaled(10, size, 6),
    padY: scaled(7, size, 5),
    rowGap: scaled(4, size, 3),
    subtitleSize: titleSize,
    subtitleHeight: titleHeight,
    nameSize,
    nameHeight: scaled(16, size, 12),
    linkSize: Math.max(9, Math.round(nameSize * 0.85)),
    linkGap: scaled(6, size, 4),
    buttonSize,
    buttonGap,
    controlsGap: scaled(14, size, 8),
    controlsWidth: buttonSize * 3 + buttonGap * 2,
  };
}

function minSizeOf({ size, fitsGrid, showLabel }: TitledCardShape) {
  const m = sequenceMetrics(size);
  const textHeight = showLabel ? m.subtitleHeight + m.rowGap + m.nameHeight : 0;
  const height = m.padY * 2 + Math.max(textHeight, m.buttonSize);
  return {
    width: m.padX * 2 + m.linkSize + m.linkGap + scaled(44, size) + m.controlsGap + m.controlsWidth,
    height: fitsGrid ? Math.max(gridHeight({ size, showLabel }), upToStep(height, HALF_STEP)) : height,
  };
}

function buttonRects(size: SizePreset, rect: Rect) {
  const m = sequenceMetrics(size);
  const side = Math.min(m.buttonSize, Math.max(12, rect.height - m.padY * 2));
  const firstX = rect.x + rect.width - m.padX - side * 3 - m.buttonGap * 2;
  const y = rect.y + (rect.height - side) / 2;
  return SEQUENCE_STATES.map((state, i) => ({
    state,
    rect: { x: firstX + i * (side + m.buttonGap), y, width: side, height: side },
  }));
}

function drawButtonIcon({ ctx }: Painter, state: SequenceState, button: Rect, color: string) {
  const { x, y } = centerOf(button);
  const size = button.width * 0.36;
  ctx.fillStyle = color;
  if (state === "paused") {
    const bar = Math.max(1.5, size * 0.32),
      gap = Math.max(1.5, size * 0.28),
      height = size * 1.15;
    ctx.fillRect(x - gap / 2 - bar, y - height / 2, bar, height);
    ctx.fillRect(x + gap / 2, y - height / 2, bar, height);
  } else if (state === "running") {
    const r = size * 0.62;
    ctx.beginPath();
    ctx.moveTo(x - r * 0.7, y - r);
    ctx.lineTo(x + r * 1.05, y);
    ctx.lineTo(x - r * 0.7, y + r);
    ctx.closePath();
    ctx.fill();
  } else {
    const side = size * 1.05;
    ctx.fillRect(x - side / 2, y - side / 2, side, side);
  }
}

function drawLinkIcon(painter: Painter, center: Point, size: number, color: string) {
  const { ctx } = painter;
  const r = size * 0.19;
  ctx.save();
  ctx.translate(center.x, center.y);
  ctx.rotate(-Math.PI / 4);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  for (const side of [-1, 1]) {
    ctx.moveTo(side * size * 0.1, -r);
    ctx.lineTo(side * size * 0.28, -r);
    ctx.arc(side * size * 0.28, 0, r, -Math.PI / 2, Math.PI / 2, side < 0);
    ctx.lineTo(side * size * 0.1, r);
  }
  ctx.moveTo(-size * 0.18, 0);
  ctx.lineTo(size * 0.18, 0);
  painter.stroke(Math.max(1, size * 0.12), color);
  ctx.restore();
}
