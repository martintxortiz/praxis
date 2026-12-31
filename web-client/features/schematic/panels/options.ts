import type { Option } from "@/components/ui/form-controls";
import type { IconPart, IconShape } from "@/components/ui/icon";
import { TextAlignCenterIcon, TextAlignLeftIcon, TextAlignRightIcon } from "@/components/ui/icons";
import type { Connection } from "../model/connection";
import type { ItemPatch } from "../model/document";
import type { ChartCurve } from "../widgets/chart";
import type { TimeWindow } from "../widgets/chart-time";
import type { Rule } from "../widgets/rules";
import { LIMITS, SIZE_SCALE, type SizePreset } from "../model/style";

type Options<K extends keyof ItemPatch> = readonly Option<NonNullable<ItemPatch[K]> & string>[];

const icon = (...content: IconPart[]): IconShape => ({ attrs: { viewBox: "0 0 16 16" }, content });
const LINE = { fill: "none", stroke: "currentColor", "stroke-width": 1.25 };
const box = (x: number, y: number, width: number, height: number): IconPart => ({
  elem: "rect",
  attrs: { x, y, width, height, rx: 1, ...LINE, "stroke-opacity": 0.55 },
});
const bar = (x: number, y: number, width: number, height: number): IconPart => ({ elem: "rect", attrs: { x, y, width, height, rx: 0.75 } });
const outline = (d: string): IconPart => ({ elem: "path", attrs: { d, ...LINE, "stroke-linecap": "round", "stroke-linejoin": "round" } });
const solid = (d: string): IconPart => ({ elem: "path", attrs: { d } });

export const LABEL_POSITIONS: Options<"labelPosition"> = [
  { value: "top", label: "Label above", icon: icon(bar(4, 2, 8, 2), box(3.5, 6, 9, 8)) },
  { value: "bottom", label: "Label below", icon: icon(box(3.5, 2, 9, 8), bar(4, 12, 8, 2)) },
  { value: "left", label: "Label on left", icon: icon(bar(2, 4, 2, 8), box(6, 3.5, 8, 9)) },
  { value: "right", label: "Label on right", icon: icon(box(2, 3.5, 8, 9), bar(12, 4, 2, 8)) },
];

export const TEXT_ALIGNMENTS: Options<"align"> = [
  { value: "left", label: "Align left", icon: TextAlignLeftIcon },
  { value: "center", label: "Align center", icon: TextAlignCenterIcon },
  { value: "right", label: "Align right", icon: TextAlignRightIcon },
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

export const labelSizeFor = (preset: SizePreset, medium: number) => Math.max(LIMITS.labelSize[0], Math.round(medium * SIZE_SCALE[preset]));

export const LEGEND_POSITIONS: Options<"legendPosition"> = [
  { value: "top-left", label: "Top left", icon: icon(box(2.5, 2.5, 11, 11), bar(4, 4, 5, 3)) },
  { value: "top-right", label: "Top right", icon: icon(box(2.5, 2.5, 11, 11), bar(7, 4, 5, 3)) },
  { value: "bottom-left", label: "Bottom left", icon: icon(box(2.5, 2.5, 11, 11), bar(4, 9, 5, 3)) },
  { value: "bottom-right", label: "Bottom right", icon: icon(box(2.5, 2.5, 11, 11), bar(7, 9, 5, 3)) },
];

export const TIME_WINDOWS: readonly Option<TimeWindow["timeWindow"]>[] = [
  { value: "automatic", label: "Automatic" },
  { value: "sliding", label: "Sliding" },
  { value: "fixed", label: "Fixed" },
];

export const PLAYHEADS: readonly Option<TimeWindow["playhead"]>[] = [
  { value: "center", label: "Center" },
  { value: "right", label: "Right" },
];

export const CURVES: readonly Option<ChartCurve["curve"]>[] = [
  { value: "linear", label: "Linear", icon: icon(outline("M2 12L6 5L10 10L14 4")) },
  { value: "smooth", label: "Smooth", icon: icon(outline("M2 12C5 12 5 4 8 4S11 12 14 12")) },
  { value: "step", label: "Step", icon: icon(outline("M2 12H6V4H10V9H14")) },
];

export const RULE_TESTS: readonly Option<Rule["test"]>[] = [
  { value: "above", label: "Above", shortLabel: ">" },
  { value: "below", label: "Below", shortLabel: "<" },
  { value: "equal", label: "Equal", shortLabel: "=" },
];

export const SWITCH_STATES: readonly Option<string>[] = [
  { value: "TRUE", label: "TRUE" },
  { value: "FALSE", label: "FALSE" },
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
