import { TextAlignCenter, TextAlignLeft, TextAlignRight } from "@carbon/icons-react";
import { createElement, type ReactNode } from "react";
import type { Icon, Option } from "@/components/ui/form-controls";
import type { Connection } from "../model/connection";
import type { ItemPatch } from "../model/document";
import { SCALES, TIME_RANGES, type ChartCurve, type TimeRange } from "../widgets/chart";
import { LIMITS, SIZE_SCALE, type SizePreset } from "../model/style";

/** The choices for each property in the properties panel. */

type Options<K extends keyof ItemPatch> = readonly Option<NonNullable<ItemPatch[K]> & string>[];

/** Icon for a shape that Carbon does not have, drawn on a 16 by 16 grid. */
function icon(...parts: ReactNode[]): Icon {
  return function OptionIcon({ size = 16, className }) {
    const props = { width: size, height: size, viewBox: "0 0 16 16", fill: "currentColor", "aria-hidden": true, className };
    // Passed one by one instead of as a list, because the parts never change and so need no keys.
    return createElement("svg", props, ...parts);
  };
}
const box = (x: number, y: number, width: number, height: number) => (
  <rect x={x} y={y} width={width} height={height} rx="1" fill="none" stroke="currentColor" strokeOpacity="0.55" strokeWidth="1.25" />
);
const bar = (x: number, y: number, width: number, height: number) => <rect x={x} y={y} width={width} height={height} rx="0.75" />;
const outline = (d: string) => <path d={d} fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" />;
const solid = (d: string) => <path d={d} />;

export const LABEL_POSITIONS: Options<"labelPosition"> = [
  { value: "top", label: "Label above", icon: icon(bar(4, 2, 8, 2), box(3.5, 6, 9, 8)) },
  { value: "bottom", label: "Label below", icon: icon(box(3.5, 2, 9, 8), bar(4, 12, 8, 2)) },
  { value: "left", label: "Label on left", icon: icon(bar(2, 4, 2, 8), box(6, 3.5, 8, 9)) },
  { value: "right", label: "Label on right", icon: icon(box(2, 3.5, 8, 9), bar(12, 4, 2, 8)) },
];

export const TEXT_ALIGNMENTS: Options<"align"> = [
  { value: "left", label: "Align left", icon: TextAlignLeft },
  { value: "center", label: "Align center", icon: TextAlignCenter },
  { value: "right", label: "Align right", icon: TextAlignRight },
];

export const LABEL_SHAPES: Options<"direction"> = [
  { value: "left", label: "Point left", icon: icon(outline("M5 4H13.5L11 8L13.5 12H5L2.5 8Z")) },
  { value: "center", label: "Rectangle", icon: icon(outline("M2.5 4h11v8h-11Z")) },
  { value: "right", label: "Point right", icon: icon(outline("M2.5 4H11L13.5 8L11 12H2.5L5 8Z")) },
];

export const SIZES: readonly Option<SizePreset>[] = [
  { value: "xs", label: "X-Small", shortLabel: "XS" },
  { value: "sm", label: "Small", shortLabel: "SM" },
  { value: "md", label: "Medium", shortLabel: "MD" },
  { value: "lg", label: "Large", shortLabel: "LG" },
  { value: "xl", label: "X-Large", shortLabel: "XL" },
];

/** Label size in pixels for each preset, where `medium` is the size a new label has. */
export const labelSizeFor = (preset: SizePreset, medium: number) => Math.max(LIMITS.labelSize[0], Math.round(medium * SIZE_SCALE[preset]));

export const RANGES: readonly Option<TimeRange>[] = (Object.keys(TIME_RANGES) as TimeRange[]).map((value) => ({ value, label: value }));

export const VALUE_SCALES: readonly Option<(typeof SCALES)[number]>[] = [
  { value: "auto", label: "Auto" },
  { value: "fixed", label: "Fixed" },
];

export const CURVES: readonly Option<ChartCurve["curve"]>[] = [
  { value: "linear", label: "Straight lines", icon: icon(outline("M2 12L6 5L10 10L14 4")) },
  { value: "smooth", label: "Smooth curve", icon: icon(outline("M2 12C5 12 5 4 8 4S11 12 14 12")) },
  { value: "step", label: "Steps", icon: icon(outline("M2 12H6V4H10V9H14")) },
];

export const ACTUATIONS: Options<"actuation"> = [
  { value: "toggle", label: "Toggle" },
  { value: "on", label: "TRUE" },
  { value: "off", label: "FALSE" },
];

export const SEQUENCE_STATES: Options<"state"> = [
  { value: "paused", label: "Paused", icon: icon(solid("M4.5 4h2.5v8h-2.5zM9 4h2.5v8h-2.5z")) },
  { value: "running", label: "Running", icon: icon(solid("M5 4L12.5 8L5 12Z")) },
  { value: "stopped", label: "Stopped", icon: icon(solid("M4.5 4.5h7v7h-7z")) },
];

export const LINE_STYLES: readonly Option<Connection["lineStyle"]>[] = [
  { value: "solid", label: "Solid" },
  { value: "dashed", label: "Dashed" },
];

const START_ARROW = "M2 8L6 5.25V10.75Z";
const END_ARROW = "M14 8L10 5.25V10.75Z";
export const ARROWS: readonly Option<Connection["arrow"]>[] = [
  { value: "none", label: "No arrows", icon: icon(outline("M2.5 8H13.5")) },
  { value: "start", label: "Arrow at start", icon: icon(outline("M5.5 8H13.5"), solid(START_ARROW)) },
  { value: "end", label: "Arrow at end", icon: icon(outline("M2.5 8H10.5"), solid(END_ARROW)) },
  { value: "both", label: "Arrows at both ends", icon: icon(outline("M5.5 8H10.5"), solid(START_ARROW + END_ARROW)) },
];
