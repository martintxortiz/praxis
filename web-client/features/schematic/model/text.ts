import { FONT_FAMILY } from "./style.ts";

/** Text measuring for the monospace canvas font. Without a DOM (server, tests) it uses the font's nominal proportions. */

let context: CanvasRenderingContext2D | null = null;
const cache = new Map<number, { charWidth: number; baseline: number }>();

/** Loads the web font. Draw everything again after it, because earlier measurements used the fallback font. */
export async function loadFont() {
  await document.fonts.load(fontOf(18)).catch(() => []);
  cache.clear();
}

/** `baseline` is the distance from the top of a line of text down to its baseline. */
export function fontMetrics(fontSize: number) {
  let metrics = cache.get(fontSize);
  if (!metrics) {
    metrics = measureFont(fontSize);
    cache.set(fontSize, metrics);
  }
  return metrics;
}

function measureFont(fontSize: number) {
  if (typeof document !== "undefined") context ??= document.createElement("canvas").getContext("2d");
  if (!context) return { charWidth: fontSize * 0.6, baseline: fontSize * 0.78 };
  context.font = fontOf(fontSize);
  const letter = context.measureText("M");
  return {
    charWidth: context.measureText("0123456789").width / 10,
    baseline: (letter.fontBoundingBoxAscent - letter.fontBoundingBoxDescent) / 2 + fontSize / 2,
  };
}

export const fontOf = (fontSize: number) => `${fontSize}px ${FONT_FAMILY}`;
export const textWidth = (text: string, fontSize: number) => text.length * fontMetrics(fontSize).charWidth;

export function truncate(text: string, maxWidth: number, fontSize: number): string {
  if (textWidth(text, fontSize) <= maxWidth) return text;
  const maxChars = Math.floor(maxWidth / fontMetrics(fontSize).charWidth);
  return maxChars <= 0 ? "" : `${text.slice(0, maxChars - 1)}…`;
}
