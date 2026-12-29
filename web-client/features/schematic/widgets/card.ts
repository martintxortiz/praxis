import { alphaOf, luminanceOf } from "../../../lib/color.ts";
import { choice, color, flag, number, text } from "../model/fields.ts";
import type { Rect, Size } from "../model/geometry.ts";
import { STEP, upToStep } from "../model/steps.ts";
import { COLORS, CORNER_RADIUS, LIMITS, SIZES, SIZE_LENGTH, SIZE_SCALE, canvasColors, type SizePreset } from "../model/style.ts";
import type { WidgetBase } from "./definition.ts";
import type { Painter } from "./painter.ts";

export const cardFields = {
  label: text(),
  size: choice(SIZES, "md"),
  // Cards that were saved before the grid do not fit it, and keep the height they had.
  fitsGrid: flag(false),
  fillColor: color(COLORS.card),
  strokeColor: color(COLORS.line),
  strokeWidth: number(0, LIMITS.strokeWidth, 2),
  borderRadius: number(CORNER_RADIUS, LIMITS.borderRadius, 2),
};

// Without a color, the text is dark on a light fill and light on a dark one.
export const cardTextFields = { textColor: color(null) };

export const titledCardFields = { ...cardFields, showLabel: flag(true) };

interface CardStyle {
  readonly fillColor: string;
  readonly strokeColor: string;
  readonly strokeWidth: number;
  readonly borderRadius: number;
}

export const cardFill = (fillColor: string) => (fillColor === COLORS.card ? canvasColors().card : fillColor);

const DARK_TEXT = "#101010";
// Above this luminance, dark text has more contrast than light text.
const LIGHT_FILL = 0.18;
const SOFTER = "d9";

// The colors of text that can be read on the fill.
export function textColorsOn(fillColor: string): { readonly text: string; readonly title: string; readonly muted: string } {
  const colors = canvasColors();
  if (fillColor === COLORS.card || alphaOf(fillColor) < 0.5) return colors;
  const text = luminanceOf(fillColor) > LIGHT_FILL ? DARK_TEXT : colors.text;
  return { text, title: text + SOFTER, muted: text + SOFTER };
}

export function drawCard(painter: Painter, card: CardStyle, rect: Rect) {
  painter.fillRect(rect, card.borderRadius, cardFill(card.fillColor));
  painter.strokeRect(rect, card.borderRadius, card.strokeWidth, card.strokeColor);
}

export const scaled = (length: number, size: SizePreset, min = 0) => Math.max(min, Math.round(length * SIZE_SCALE[size]));

export interface CardShape {
  readonly size: SizePreset;
  readonly fitsGrid: boolean;
  readonly showLabel?: boolean;
}

export interface TitledCardShape extends CardShape {
  readonly showLabel: boolean;
}

const TITLE_ROOM = STEP;
// Widths have few different values, so that the cards in a column get the same one.
const WIDTH_STEP = STEP * 2;

// Without a title, a card on the grid is as high as a symbol of the same size.
export const gridHeight = ({ size, showLabel = false }: Pick<CardShape, "size" | "showLabel">) => SIZE_LENGTH[size] + (showLabel ? TITLE_ROOM : 0);

export const cardWidth = ({ fitsGrid }: Pick<CardShape, "fitsGrid">, width: number) => (fitsGrid ? upToStep(width, WIDTH_STEP) : width);

export function cardMetrics(size: SizePreset, fitsGrid = false) {
  const padX = scaled(12, size);
  const titleHeight = scaled(14, size);
  const gap = scaled(6, size);
  const textHeight = scaled(18, size);
  const padY = fitsGrid ? (gridHeight({ size, showLabel: true }) - titleHeight - gap - textHeight) / 2 : scaled(9, size);
  return {
    padX,
    padY,
    titleSize: scaled(12, size),
    titleHeight,
    gap,
    textSize: textHeight,
    textHeight,
    unitSize: scaled(12, size),
    titled: { width: scaled(104, size), height: padY * 2 + titleHeight + gap + textHeight },
    compact: { width: scaled(64, size), height: fitsGrid ? gridHeight({ size }) : padY * 2 + textHeight },
  };
}

export function titledMinSize(card: CardShape): Size {
  const { titled, compact } = cardMetrics(card.size, card.fitsGrid);
  return card.showLabel ? titled : compact;
}

export function keepAboveMinimum<W extends WidgetBase & CardShape>(before: W, edited: W, minSizeOf: (card: W) => Size) {
  const resized = before.size !== edited.size;
  const changedTitle = before.showLabel !== edited.showLabel;
  // A card takes its height on the grid as soon as its size is chosen.
  const after = { ...edited, fitsGrid: edited.fitsGrid || resized };
  const min = minSizeOf(after);
  const height = (resized || changedTitle) && after.height !== undefined && after.height < min.height ? undefined : after.height;
  // The middle stays at its height, so that the pipes stay straight.
  const growth = (height ?? min.height) - (before.height ?? minSizeOf(before).height);
  return {
    fitsGrid: after.fitsGrid,
    width: resized && after.width !== undefined && after.width < min.width ? undefined : after.width,
    height,
    y: after.fitsGrid && (resized || changedTitle) ? after.y - growth / 2 : after.y,
  };
}
