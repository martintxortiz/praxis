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

// The relative luminance of WCAG 2, 0 for black and 1 for white.
export function luminanceOf(hex: string): number {
  const [r, g, b] = channelsOf(hex).map((channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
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
  const digits = [channel(5), channel(3), channel(1), a].map((n) =>
    Math.round(clamp(n, 0, 1) * 255)
      .toString(16)
      .padStart(2, "0"),
  );
  return normalizeHexColor(digits.join(""))!;
}
