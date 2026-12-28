import { readTheme, type Theme } from "../../../lib/theme.ts";

/** Canonical defaults shared across the schematic and saved widget fallbacks. */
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

export interface CanvasColors {
  readonly surface: string;
  readonly card: string;
  readonly accent: string;
  readonly line: string;
  readonly title: string;
  readonly text: string;
  readonly muted: string;
  readonly stale: string;
  readonly grid: string;
  readonly legend: string;
  readonly hidden: string;
  readonly track: string;
  readonly toggleActive: string;
  readonly sequenceIdle: string;
}

const CANVAS_PALETTES: Record<Theme, CanvasColors> = {
  default: {
    ...COLORS,
    grid: "#2b2b2b",
    legend: "#292929e6",
    hidden: "#5a5a5a",
    track: "#151515",
    toggleActive: "#383838",
    sequenceIdle: "#272727",
  },
  "high-contrast": {
    surface: "#000000",
    card: "#101010",
    accent: "#295ad9",
    line: "#ffffff",
    title: "#ababab",
    text: "#ffffff",
    muted: "#888888",
    stale: "#ff4848",
    grid: "#1f1f1f",
    legend: "#1d1d1de6",
    hidden: "#565656",
    track: "#060606",
    toggleActive: "#2f2f2f",
    sequenceIdle: "#1b1b1b",
  },
};

/** Active canvas palette for the selected theme. */
export const canvasColors = (theme: Theme = readTheme()): CanvasColors => CANVAS_PALETTES[theme];

export const FONT_FAMILY = '"IBM Plex Mono", monospace';
export const CORNER_RADIUS = 2;

/** Limits for editable numbers, as [min, max]. */
export const LIMITS = {
  widgetSize: [16, 10_000],
  /** Far beyond any real schematic. Much larger numbers are too coarse to move by a pixel. */
  position: [-1e7, 1e7],
  labelSize: [8, 72],
  strokeWidth: [0, 32],
  connectionWidth: [1, 24],
  lineWidth: [0.5, 16],
  borderRadius: [0, 500],
  channelValue: [-1e9, 1e9],
  /** In seconds. At least one, because devices and the API can be silent for that long while everything works. */
  staleAfter: [1, 86_400],
} as const;

/** Distances in screen pixels: divide by the zoom to get canvas units. */
export const SCREEN = {
  hitTolerance: 6,
  portHit: 9,
  portSnap: 18,
  tapSnap: 14,
  centerSnap: 12,
  alignSnap: 4,
  /** What is lined up lets go a little later than it snaps, so that it stays put while the mouse button is released. */
  alignHold: 7,
  resizeHandle: 7,
  resizeCornerHit: 17,
  resizeEdgeHit: 8,
  segmentHandleLength: 10,
  segmentHandleThickness: 4,
} as const;

export const SIZES = ["xs", "sm", "md", "lg", "xl"] as const;
export type SizePreset = (typeof SIZES)[number];
/** Card, text and label scale for each size preset. */
export const SIZE_SCALE: Record<SizePreset, number> = { xs: 0.625, sm: 0.75, md: 1, lg: 1.35, xl: 1.75 };
