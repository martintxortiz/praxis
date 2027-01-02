import { clamp } from "./values.ts";

export interface Hsva {
  readonly h: number;
  readonly s: number;
  readonly v: number;
  readonly a: number;
}

const HEX_COLOR = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/;

export function normalizeHexColor(input: string): string | null {
  const digits = HEX_COLOR.exec(input.trim().toLowerCase())?.[1];
  if (!digits) return null;
  const long = digits.length <= 4 ? digits.replace(/./g, "$&$&") : digits;
  return `#${long.length === 8 && long.endsWith("ff") ? long.slice(0, 6) : long}`;
}

function channelsOf(hex: string): [number, number, number, number] {
  const digits = (normalizeHexColor(hex) ?? "#ffffff").slice(1).padEnd(8, "f");
  const channel = (i: number) => Number.parseInt(digits.slice(i * 2, i * 2 + 2), 16) / 255;
  return [channel(0), channel(1), channel(2), channel(3)];
}

function toHex(channels: readonly number[]): string {
  const digits = channels.map((n) =>
    Math.round(clamp(n, 0, 1) * 255)
      .toString(16)
      .padStart(2, "0"),
  );
  return normalizeHexColor(digits.join(""))!;
}

// The relative luminance of WCAG 2, 0 for black and 1 for white.
export function luminanceOf(hex: string): number {
  const [r, g, b] = channelsOf(hex).map((channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastOf(a: string, b: string): number {
  const [dark, light] = [luminanceOf(a), luminanceOf(b)].sort((x, y) => x - y);
  return (light + 0.05) / (dark + 0.05);
}

// Above this luminance, black has more contrast than white.
const MIDDLE = 0.18;
export const readableOn = (background: string) => (luminanceOf(background) > MIDDLE ? "#000000" : "#ffffff");

// Canvases ask for the same few colors in every frame.
const visible = new Map<string, string>();

// The color itself, or the nearest shade of it that can be seen on the background. The contrast is 3 for lines and 4.5 for text.
export function visibleOn(color: string, background: string, contrast = 3): string {
  const key = `${color} ${background} ${contrast}`;
  const known = visible.get(key);
  if (known) return known;
  const [r, g, b, a] = channelsOf(color);
  const target = readableOn(background) === "#ffffff" ? 1 : 0;
  let shade = color;
  for (let share = 0.02; contrastOf(shade, background) < contrast && share <= 1; share += 0.02) {
    shade = toHex([r, g, b].map((channel) => channel + (target - channel) * share).concat(a));
  }
  if (visible.size > 500) visible.clear();
  visible.set(key, shade);
  return shade;
}

export const alphaOf = (hex: string | null) => (hex ? channelsOf(hex)[3] : 0);

export function hexToHsva(hex: string): Hsva {
  const [r, g, b, a] = channelsOf(hex);
  const v = Math.max(r, g, b);
  const spread = v - Math.min(r, g, b);
  const sextant = spread === 0 ? 0 : v === r ? (g - b) / spread : v === g ? (b - r) / spread + 2 : (r - g) / spread + 4;
  return { h: ((sextant + 6) % 6) * 60, s: v === 0 ? 0 : spread / v, v, a };
}

export function hsvaToHex({ h, s, v, a }: Hsva): string {
  const channel = (offset: number) => {
    const k = (offset + h / 60) % 6;
    return v - v * s * clamp(Math.min(k, 4 - k), 0, 1);
  };
  return toHex([channel(5), channel(3), channel(1), a]);
}
