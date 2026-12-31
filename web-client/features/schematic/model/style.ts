import { normalizeHexColor, visibleOn } from "../../../lib/color.ts";
import { readTheme, type Theme } from "../../../lib/theme.ts";

// Saved documents hold these colors where nobody picked another one. Each theme draws its own color in their place.
export const COLORS = {
  surface: "#101010",
  card: "#1e1e1e",
  accent: "#325dcd",
  line: "#ffffff",
  title: "#a3a3a3",
  text: "#f5f5f5",
  muted: "#858585",
  stale: "#f84d4d",
} as const;

export const STATE_COLORS = { on: "#4caf50", off: "#f84d4d" } as const;

export interface CanvasColors {
  readonly surface: string;
  readonly card: string;
  readonly accent: string;
  readonly focus: string;
  readonly line: string;
  readonly title: string;
  readonly text: string;
  readonly muted: string;
  readonly stale: string;
  readonly reading: string;
  readonly grid: string;
  readonly step: string;
  readonly legend: string;
  readonly hidden: string;
  readonly track: string;
  readonly toggleActive: string;
  readonly sequenceIdle: string;
}

const CANVAS_PALETTES: Record<Theme, CanvasColors> = {
  light: {
    surface: "#ffffff",
    card: "#eeeeee",
    accent: "#325dcd",
    focus: "#2450b8",
    line: "#000000",
    title: "#4d4d4d",
    text: "#171717",
    muted: "#5e5e5e",
    stale: "#b91c1c",
    reading: "#7d5100",
    grid: "#d4d4d4",
    step: "#eeeeee",
    legend: "#ffffffe6",
    hidden: "#747474",
    track: "#ffffff",
    toggleActive: "#c8c8c8",
    sequenceIdle: "#d4d4d4",
  },
  dark: {
    surface: "#101010",
    card: "#222222",
    accent: "#325dcd",
    focus: "#6b9bff",
    line: "#ffffff",
    title: "#a6a6a6",
    text: "#f5f5f5",
    muted: "#939393",
    stale: "#ff6464",
    reading: "#facc15",
    grid: "#363636",
    step: "#1c1c1c",
    legend: "#2c2c2ce6",
    hidden: "#7e7e7e",
    track: "#0f0f0f",
    toggleActive: "#454545",
    sequenceIdle: "#343434",
  },
  darker: {
    surface: "#000000",
    card: "#1a1a1a",
    accent: "#295ad9",
    focus: "#6b9bff",
    line: "#ffffff",
    title: "#ababab",
    text: "#ffffff",
    muted: "#939393",
    stale: "#ff6464",
    reading: "#ffdb0a",
    grid: "#2e2e2e",
    step: "#121212",
    legend: "#262626e6",
    hidden: "#7e7e7e",
    track: "#000000",
    toggleActive: "#404040",
    sequenceIdle: "#2b2b2b",
  },
};

export const canvasColors = (theme: Theme = readTheme()): CanvasColors => CANVAS_PALETTES[theme];

// The color that the theme shows for a saved color, when that is the default one.
export function themeColor(color: string, fallback: string): string {
  const name = color === fallback && (Object.keys(COLORS) as (keyof typeof COLORS)[]).find((key) => COLORS[key] === fallback);
  return name ? canvasColors()[name] : color;
}

export const isLine = (color: string) => normalizeHexColor(color) === COLORS.line;

// The color to draw a line with. A color that was picked in one theme must also be seen in the others.
export function lineOn(color: string, background: string = canvasColors().surface, contrast?: number): string {
  return visibleOn(isLine(color) ? canvasColors().line : color, background, contrast);
}

export const FONT_FAMILY = '"IBM Plex Mono", monospace';
export const CORNER_RADIUS = 2;

export const LIMITS = {
  widgetSize: [16, 10_000],
  position: [-1e7, 1e7],
  labelSize: [8, 72],
  strokeWidth: [0, 32],
  connectionWidth: [1, 24],
  lineWidth: [0.5, 16],
  borderRadius: [0, 500],
  channelValue: [-1e9, 1e9],
  staleAfter: [1, 86_400],
  timeRange: [1, 86_400],
  // Until the year 2100.
  moment: [0, 4_102_444_800_000],
  precision: [0, 20],
} as const;

export const SCREEN = {
  hitTolerance: 6,
  portHit: 9,
  portSnap: 18,
  sideHit: 12,
  sideDepth: 5,
  sideSnap: 8,
  tapSnap: 14,
  centerSnap: 12,
  alignSnap: 4,
  alignHold: 7,
  resizeHandle: 7,
  resizeCornerHit: 17,
  resizeEdgeHit: 8,
  segmentHandleLength: 10,
  segmentHandleThickness: 4,
} as const;

export const SIZES = ["xs", "sm", "md", "lg", "xl"] as const;
export type SizePreset = (typeof SIZES)[number];
export const SIZE_SCALE: Record<SizePreset, number> = { xs: 0.625, sm: 0.75, md: 1, lg: 1.35, xl: 1.75 };
// The length of a symbol on the grid, and the height of a card without a title.
export const SIZE_LENGTH: Record<SizePreset, number> = { xs: 20, sm: 30, md: 40, lg: 60, xl: 80 };
