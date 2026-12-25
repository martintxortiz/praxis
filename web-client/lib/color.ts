export interface RgbaColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface HsvaColor {
  h: number;
  s: number;
  v: number;
  a: number;
}

const HEX_COLOR_RE = /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

/** Normalizes 3/4/6/8-digit hex strings to lowercase `#rrggbb` or `#rrggbbaa` (stripping opaque `ff`). */
export function normalizeHexColor(raw: string): string | null {
  const match = HEX_COLOR_RE.exec(raw.trim());
  if (!match) return null;
  let hex = match[1].toLowerCase();
  if (hex.length <= 4) hex = Array.from(hex, (ch) => ch + ch).join("");
  return hex.length === 8 && hex.endsWith("ff") ? `#${hex.slice(0, 6)}` : `#${hex}`;
}

export function parseHexRgba(hex: string): RgbaColor | null {
  const normalized = normalizeHexColor(hex);
  if (!normalized) return null;
  const body = normalized.slice(1);
  return {
    r: Number.parseInt(body.slice(0, 2), 16),
    g: Number.parseInt(body.slice(2, 4), 16),
    b: Number.parseInt(body.slice(4, 6), 16),
    a: body.length === 8 ? Number.parseInt(body.slice(6, 8), 16) / 255 : 1,
  };
}

export function hasVisibleAlpha(hex: string | undefined): boolean {
  return Boolean(hex && (parseHexRgba(hex)?.a ?? 0) > 0);
}

export function hexToHsva(hex: string): HsvaColor {
  const rgba = parseHexRgba(hex) ?? { r: 255, g: 255, b: 255, a: 1 };
  const r = rgba.r / 255;
  const g = rgba.g / 255;
  const b = rgba.b / 255;
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d !== 0) {
    if (max === r) h = 60 * (((g - b) / d) % 6);
    else if (max === g) h = 60 * ((b - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
    if (h < 0) h += 360;
  }
  return { h, s: max === 0 ? 0 : d / max, v: max, a: rgba.a };
}

export function hsvaToHex({ h, s, v, a }: HsvaColor): string {
  const hue = ((h % 360) + 360) % 360;
  const sat = Math.max(0, Math.min(1, s));
  const val = Math.max(0, Math.min(1, v));
  const c = val * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = val - c;
  const [r1, g1, b1] =
    hue < 60
      ? [c, x, 0]
      : hue < 120
        ? [x, c, 0]
        : hue < 180
          ? [0, c, x]
          : hue < 240
            ? [0, x, c]
            : hue < 300
              ? [x, 0, c]
              : [c, 0, x];
  const byte = (n: number) => Math.round(n * 255).toString(16).padStart(2, "0");
  const rgb = `#${byte(r1 + m)}${byte(g1 + m)}${byte(b1 + m)}`;
  const alphaByte = Math.round(Math.max(0, Math.min(1, a)) * 255);
  return alphaByte >= 255 ? rgb : `${rgb}${alphaByte.toString(16).padStart(2, "0")}`;
}
