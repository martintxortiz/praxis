import { choice, color, flag, number, text } from "../model/fields.ts";
import type { Rect, Size } from "../model/geometry.ts";
import { COLORS, CORNER_RADIUS, LIMITS, SIZES, SIZE_SCALE, canvasColors, type SizePreset } from "../model/style.ts";
import type { WidgetBase } from "./definition.ts";
import type { Painter } from "./painter.ts";

/** What the label, value, toggle and sequence widgets have in common: a filled card with scalable text. */

export const cardFields = {
  label: text(),
  size: choice(SIZES, "md"),
  fillColor: color(COLORS.card),
  strokeColor: color(COLORS.line),
  strokeWidth: number(0, LIMITS.strokeWidth, 2),
  borderRadius: number(CORNER_RADIUS, LIMITS.borderRadius, 2),
};

/** For cards whose title row can be hidden. */
export const titledCardFields = { ...cardFields, showLabel: flag(true) };

interface CardStyle {
  readonly fillColor: string;
  readonly strokeColor: string;
  readonly strokeWidth: number;
  readonly borderRadius: number;
}

/** Resolves the default card fill against the active theme while keeping custom colors as saved. */
export const cardFill = (fillColor: string) => (fillColor === COLORS.card ? canvasColors().card : fillColor);

/** Draws the background and the outline. */
export function drawCard(painter: Painter, card: CardStyle, rect: Rect) {
  painter.fillRect(rect, card.borderRadius, cardFill(card.fillColor));
  painter.strokeRect(rect, card.borderRadius, card.strokeWidth, card.strokeColor);
}

/** Scales a base length to a size preset, never going below `min`. */
export const scaled = (length: number, size: SizePreset, min = 0) => Math.max(min, Math.round(length * SIZE_SCALE[size]));

/** Every distance and text size of a card, in canvas units. */
export function cardMetrics(size: SizePreset) {
  const padX = scaled(12, size);
  const padY = scaled(9, size);
  const titleHeight = scaled(14, size);
  const gap = scaled(6, size);
  const textHeight = scaled(18, size);
  return {
    padX,
    padY,
    titleSize: scaled(12, size),
    titleHeight,
    gap,
    textSize: textHeight,
    textHeight,
    unitSize: scaled(12, size),
    /** Smallest size with and without the title row. */
    titled: { width: scaled(104, size), height: padY * 2 + titleHeight + gap + textHeight },
    compact: { width: scaled(64, size), height: padY * 2 + textHeight },
  };
}

/** The smallest size of a card, which depends on whether it shows its title. */
export function titledMinSize(card: { readonly size: SizePreset; readonly showLabel: boolean }): Size {
  const { titled, compact } = cardMetrics(card.size);
  return card.showLabel ? titled : compact;
}

/** Drops an explicit size that has become too small after changing the size preset or showing the title. */
export function keepAboveMinimum(
  before: { readonly size: SizePreset; readonly showLabel?: boolean },
  after: WidgetBase & { readonly size: SizePreset; readonly showLabel?: boolean },
  min: Size,
): Partial<WidgetBase> {
  const resized = before.size !== after.size;
  const gainedTitle = before.showLabel !== after.showLabel;
  return {
    width: resized && after.width !== undefined && after.width < min.width ? undefined : after.width,
    height: (resized || gainedTitle) && after.height !== undefined && after.height < min.height ? undefined : after.height,
  };
}
