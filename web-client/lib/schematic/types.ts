import {
  BUILTIN_SCHEMATIC_SYMBOLS,
  getAllSymbols,
  getInlineCompiledSymbol,
  getSymbolById,
  type CompiledSchematicSymbol,
  type SchematicSymbolDefinition,
  type SymbolAlignmentMode,
} from "./symbols.ts";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface Viewport {
  x: number;
  y: number;
  scale: number;
}

export type GuideOrientation = "vertical" | "horizontal";
export type GuideKind = "edge" | "center";
export type ResizeHandleId = "nw" | "ne" | "sw" | "se" | "n" | "s" | "w" | "e";
export type DragAxisLock = "x" | "y" | null;
export type ZOrderOp = "front" | "forward" | "backward" | "back";

export interface AlignmentGuide {
  orientation: GuideOrientation;
  kind: GuideKind;
  position: number;
  start: number;
  end: number;
  anchors: number[];
}

export type ValveAsset = string;
export type SchematicShapeAsset = string;
export type SchematicAssetType = string;
export type LabelPosition = "top" | "bottom" | "left" | "right";
export type LabelDirection = "left" | "center" | "right";
export type TextAlign = "left" | "center" | "right";
export type ValveOrientation = "horizontal" | "vertical";
export type ValveRotation = number;
export type ValveState = "open" | "closed";
export type ToggleSide = "left" | "right";
export type SequenceState = "stopped" | "running" | "paused";
export type ValueSizePreset = "xs" | "sm" | "md" | "lg" | "xl";
export type ConnectionSide = "top" | "right" | "bottom" | "left";
export type ConnectionLineStyle = "solid" | "dashed";
export type ConnectionArrow = "none" | "end" | "start" | "both";

export const CONNECTION_SIDES: readonly ConnectionSide[] = ["top", "right", "bottom", "left"];

export const CONNECTION_LINE_STYLES: readonly { value: ConnectionLineStyle; label: string }[] = [
  { value: "solid", label: "Solid" },
  { value: "dashed", label: "Dashed" },
];

export const CONNECTION_ARROWS: readonly { value: ConnectionArrow; label: string }[] = [
  { value: "none", label: "None" },
  { value: "end", label: "End" },
  { value: "start", label: "Start" },
  { value: "both", label: "Both" },
];

export const LABEL_POSITIONS: readonly { value: LabelPosition; label: string }[] = [
  { value: "top", label: "Top" },
  { value: "bottom", label: "Bottom" },
  { value: "left", label: "Left" },
  { value: "right", label: "Right" },
];

export const LABEL_DIRECTIONS: readonly { value: LabelDirection; label: string }[] = [
  { value: "left", label: "Left" },
  { value: "center", label: "Center" },
  { value: "right", label: "Right" },
];

export const TEXT_ALIGNMENTS: readonly { value: TextAlign; label: string }[] = [
  { value: "left", label: "Left" },
  { value: "center", label: "Middle" },
  { value: "right", label: "Right" },
];

export const VALVE_ORIENTATIONS: readonly { value: ValveOrientation; label: string }[] = [
  { value: "horizontal", label: "Horizontal" },
  { value: "vertical", label: "Vertical" },
];

export const VALVE_STATES: readonly { value: ValveState; label: string }[] = [
  { value: "open", label: "Open" },
  { value: "closed", label: "Closed" },
];

export const TOGGLE_SIDES: readonly ToggleSide[] = ["left", "right"];
export const SEQUENCE_STATES: readonly SequenceState[] = ["stopped", "running", "paused"];

export const VALUE_SIZE_PRESETS: readonly {
  value: ValueSizePreset;
  label: string;
  shortLabel: string;
  scale: number;
}[] = [
  { value: "xs", label: "X-Small", shortLabel: "XS", scale: 0.625 },
  { value: "sm", label: "Small", shortLabel: "SM", scale: 0.75 },
  { value: "md", label: "Medium", shortLabel: "MD", scale: 1 },
  { value: "lg", label: "Large", shortLabel: "LG", scale: 1.35 },
  { value: "xl", label: "X-Large", shortLabel: "XL", scale: 1.75 },
];

export const VALUE_SIZE_SCALE: Readonly<Record<ValueSizePreset, number>> = {
  xs: 0.625,
  sm: 0.75,
  md: 1,
  lg: 1.35,
  xl: 1.75,
};

export const VALVE_ROTATIONS: readonly ValveRotation[] = [0, 90, 180, 270];

export const VALVE_SIZE_PX: Readonly<Record<ValueSizePreset, number>> = {
  xs: 24,
  sm: 32,
  md: 40,
  lg: 56,
  xl: 72,
};

export const DEFAULTS = {
  lineStyle: "solid" as ConnectionLineStyle,
  arrow: "none" as ConnectionArrow,
  labelPosition: "bottom" as LabelPosition,
  labelDirection: "center" as LabelDirection,
  textAlign: "left" as TextAlign,
  valveOrientation: "horizontal" as ValveOrientation,
  valveRotation: 0 as ValveRotation,
  valveState: "open" as ValveState,
  toggleLeftLabel: "ENABLED",
  toggleRightLabel: "DISABLED",
  toggleValue: "right" as ToggleSide,
  sequenceLabel: "SEQUENCE",
  sequenceSubtitle: "system",
  sequenceState: "stopped" as SequenceState,
  valueSize: "md" as ValueSizePreset,
} as const;

export const LIMITS = {
  connectionWidth: [1, 24] as const,
  labelSize: [8, 72] as const,
  assetMinSize: 16,
  widgetMaxSize: 10_000,
  borderWidth: [0, 32] as const,
  borderRadius: [0, 500] as const,
} as const;

function makeGuard<T extends string>(values: readonly T[]) {
  const set = new Set<string>(values);
  return (v: unknown): v is T => typeof v === "string" && set.has(v);
}

export const isFourWayAlignment = (mode: SymbolAlignmentMode): mode is "cardinal" | "corner" =>
  mode === "cardinal" || mode === "corner";

export const isValveAsset = (v: unknown): v is string =>
  typeof v === "string" && Boolean(getSymbolById(v));
export const isSchematicShapeAsset = (v: unknown): v is string =>
  v === "box" || isValveAsset(v);
export const isLabelPosition = makeGuard(LABEL_POSITIONS.map((p) => p.value));
export const isLabelDirection = makeGuard(LABEL_DIRECTIONS.map((d) => d.value));
export const isTextAlign = makeGuard(TEXT_ALIGNMENTS.map((a) => a.value));
export const isValveOrientation = makeGuard(VALVE_ORIENTATIONS.map((o) => o.value));
export const isValveRotation = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);
export const isValveState = makeGuard(VALVE_STATES.map((s) => s.value));
export const isToggleSide = makeGuard(TOGGLE_SIDES);
export const isSequenceState = makeGuard(SEQUENCE_STATES);
export const isValueSizePreset = makeGuard(VALUE_SIZE_PRESETS.map((p) => p.value));
export const isConnectionSide = makeGuard(CONNECTION_SIDES);
export const isConnectionLineStyle = makeGuard(CONNECTION_LINE_STYLES.map((s) => s.value));
export const isConnectionArrow = makeGuard(CONNECTION_ARROWS.map((a) => a.value));

export interface SchematicAssetSpec {
  readonly id: SchematicAssetType;
  readonly name: string;
  readonly folder: string;
  readonly defaultWidth: number;
  readonly defaultHeight: number;
}

export interface SchematicAssetFolder {
  readonly name: string;
  readonly items: readonly SchematicAssetSpec[];
}

export const STRUCTURAL_ASSETS: readonly SchematicAssetSpec[] = [
  { id: "box", name: "Box", folder: "Shapes", defaultWidth: 120, defaultHeight: 160 },
  { id: "label", name: "Label", folder: "Shapes", defaultWidth: 80, defaultHeight: 36 },
  { id: "value", name: "Value", folder: "Telemetry", defaultWidth: 104, defaultHeight: 56 },
  { id: "toggle", name: "Toggle", folder: "Controls", defaultWidth: 162, defaultHeight: 54 },
  { id: "sequence", name: "Sequence", folder: "Controls", defaultWidth: 210, defaultHeight: 48 },
];

const symbolToAssetSpec = (s: CompiledSchematicSymbol): SchematicAssetSpec => ({
  id: s.id,
  name: s.name,
  folder: s.folder,
  defaultWidth: s.baseWidth,
  defaultHeight: s.baseHeight,
});

export const SCHEMATIC_ASSETS: readonly SchematicAssetSpec[] = [
  ...STRUCTURAL_ASSETS,
  ...BUILTIN_SCHEMATIC_SYMBOLS.map(symbolToAssetSpec),
];

export function getSchematicAssets(): SchematicAssetSpec[] {
  return [...STRUCTURAL_ASSETS, ...getAllSymbols().map(symbolToAssetSpec)];
}

export const SCHEMATIC_ASSET_BY_ID = new Map<string, SchematicAssetSpec>(
  SCHEMATIC_ASSETS.map((a) => [a.id, a]),
);

export const ASSET_DRAG_MIME = "application/x-praxis-asset";

export function isSchematicAssetType(value: unknown): value is SchematicAssetType {
  if (typeof value !== "string" || !value) return false;
  return (
    value === "box" ||
    value === "label" ||
    value === "value" ||
    value === "toggle" ||
    value === "sequence" ||
    Boolean(getSymbolById(value))
  );
}

export function filterAssetFolders(
  query: string,
  assets: readonly SchematicAssetSpec[] = getSchematicAssets(),
): SchematicAssetFolder[] {
  const q = query.trim().toLowerCase();
  const grouped = new Map<string, SchematicAssetSpec[]>();
  for (const asset of assets) {
    if (
      q &&
      !asset.name.toLowerCase().includes(q) &&
      !asset.id.toLowerCase().includes(q) &&
      !asset.folder.toLowerCase().includes(q)
    ) {
      continue;
    }
    const list = grouped.get(asset.folder);
    if (list) list.push(asset);
    else grouped.set(asset.folder, [asset]);
  }
  return Array.from(grouped, ([name, items]) => ({ name, items }));
}

export const writeDraggedAsset = (dt: Pick<DataTransfer, "setData">, asset: SchematicAssetType) => {
  dt.setData(ASSET_DRAG_MIME, asset);
};

export const hasDraggedAsset = (dt: Pick<DataTransfer, "types"> | null | undefined) =>
  Boolean(dt && Array.from(dt.types).includes(ASSET_DRAG_MIME));

export const readDraggedAsset = (dt: Pick<DataTransfer, "getData"> | null | undefined): SchematicAssetType | null => {
  const raw = dt?.getData(ASSET_DRAG_MIME);
  return isSchematicAssetType(raw) ? raw : null;
};

interface SharedWidgetStyle {
  fillColor?: string;
  strokeColor?: string;
  borderWidth?: number;
  borderRadius?: number;
}

export interface SchematicChannelWidget extends SharedWidgetStyle {
  id: string;
  kind?: "channel";
  x: number;
  y: number;
  width?: number;
  height?: number;
  channel: string;
  title?: string;
  showLabel?: boolean;
  unit?: string;
  align?: TextAlign;
  size?: ValueSizePreset;
  precision?: number;
}

export interface SchematicAssetWidget extends SharedWidgetStyle {
  id: string;
  kind: "asset";
  asset: SchematicShapeAsset;
  /** Embedded symbol definition for custom/overridden symbols so saved schematics stay self-contained. */
  symbol?: SchematicSymbolDefinition;
  x: number;
  y: number;
  width: number;
  height: number;
  orientation?: ValveOrientation;
  rotation?: ValveRotation;
  mirror?: boolean;
  valveState?: ValveState;
  label?: string;
  showLabel?: boolean;
  labelPosition?: LabelPosition;
  labelSize?: number;
}

export interface SchematicLabelWidget extends SharedWidgetStyle {
  id: string;
  kind: "label";
  x: number;
  y: number;
  width?: number;
  height?: number;
  label?: string;
  direction?: LabelDirection;
  size?: ValueSizePreset;
}

export interface SchematicToggleWidget extends SharedWidgetStyle {
  id: string;
  kind: "toggle";
  x: number;
  y: number;
  width?: number;
  height?: number;
  label?: string;
  showLabel?: boolean;
  leftLabel?: string;
  rightLabel?: string;
  value?: ToggleSide;
  size?: ValueSizePreset;
}

export interface SchematicSequenceWidget extends SharedWidgetStyle {
  id: string;
  kind: "sequence";
  x: number;
  y: number;
  width?: number;
  height?: number;
  label?: string;
  subtitle?: string;
  showLabel?: boolean;
  state?: SequenceState;
  size?: ValueSizePreset;
}

export type SchematicWidget =
  | SchematicChannelWidget
  | SchematicAssetWidget
  | SchematicLabelWidget
  | SchematicToggleWidget
  | SchematicSequenceWidget;

export interface WidgetConnectionEndpoint {
  kind?: "widget";
  widgetId: string;
  side: ConnectionSide;
  /** Normalized offset along the face [0..1]; omitted means 0.5 (center). */
  t?: number;
}

export interface TapConnectionEndpoint {
  kind: "tap";
  connectionId: string;
  t: number;
}

export type ConnectionEndpoint = WidgetConnectionEndpoint | TapConnectionEndpoint;

export interface SchematicConnection {
  id: string;
  from: ConnectionEndpoint;
  to: ConnectionEndpoint;
  strokeColor?: string;
  strokeWidth?: number;
  lineStyle?: ConnectionLineStyle;
  arrow?: ConnectionArrow;
  label?: string;
  showLabel?: boolean;
  labelSize?: number;
  waypoints?: Point[];
}

export interface SchematicConnectionPropertyPatch {
  label?: string;
  showLabel?: boolean;
  labelSize?: number;
  lineStyle?: ConnectionLineStyle;
  arrow?: ConnectionArrow;
  strokeColor?: string;
  strokeWidth?: number;
}

export interface SchematicWidgetPropertyPatch {
  label?: string;
  channel?: string;
  unit?: string;
  align?: TextAlign;
  direction?: LabelDirection;
  orientation?: ValveOrientation;
  rotation?: ValveRotation;
  rotationDelta?: number;
  mirror?: boolean;
  valveState?: ValveState;
  toggleLeftLabel?: string;
  toggleRightLabel?: string;
  toggleValue?: ToggleSide;
  sequenceSubtitle?: string;
  sequenceState?: SequenceState;
  size?: ValueSizePreset;
  width?: number;
  height?: number;
  showLabel?: boolean;
  labelPosition?: LabelPosition;
  labelSize?: number;
  fillColor?: string;
  strokeColor?: string;
  borderWidth?: number;
  borderRadius?: number;
}

export interface SchematicDocument {
  widgets: SchematicWidget[];
  connections: SchematicConnection[];
}

export interface DraftConnection {
  mode: "create" | "reconnect-from" | "reconnect-to";
  connectionId?: string;
  anchor: ConnectionEndpoint;
  cursor: Point;
  snapped: (ConnectionEndpoint & { point: Point }) | null;
}

export interface TapNode {
  kind: "tap";
  connectionId: string;
  t: number;
  point: Point;
  orientation: GuideOrientation;
}

export interface ConnectionSegmentHandle {
  index: number;
  orientation: GuideOrientation;
  midpoint: Point;
  cursor: "ns-resize" | "ew-resize";
}

export interface ResizeHandleSpec {
  id: ResizeHandleId;
  xSign: -1 | 0 | 1;
  ySign: -1 | 0 | 1;
  cursor: "nwse-resize" | "nesw-resize" | "ns-resize" | "ew-resize";
}

export interface DragSession {
  leadId: string;
  startPositions: Map<string, Point>;
  groupBounds: Rect;
  otherRects: Rect[];
  movingFlowT?: { x: number; y: number };
  otherFlowTs?: { x: number; y: number }[];
  extraPoints?: Point[];
}

export const SCHEMATIC_STYLE = {
  surface: "#101010",
  background: "#1e1e1e",
  toggleTrack: "#151515",
  toggleActive: "#383838",
  sequenceButtonBg: "#272727",
  sequenceRunBg: "#4caf50",
  sequencePauseBg: "#d97706",
  sequenceStopBg: "#f84d4d",
  accent: "#325dcd",
  titleFill: "#a3a3a3",
  textFill: "#f5f5f5",
  unitFill: "#858585",
  boxStroke: "#ffffff",
  boxBorderWidth: 2,
  valveBaseSize: 40,
  valveStrokeWidth: 1.35,
  valveBarThickness: 4.5,
  valveOpenColor: "#4caf50",
  valveClosedColor: "#f84d4d",
  connectionStroke: "#ffffff",
  connectionWidth: 1.5,
  connectionDashLength: 6,
  connectionDashGap: 4,
  connectionArrowLength: 8,
  connectionArrowHalfWidth: 3.5,
  connectionLabelFontSize: 12,
  connectionLabelHeight: 14,
  portDotRadius: 3.5,
  portDotHoverRadius: 4.5,
  portHitRadius: 9,
  portSnapRadius: 18,
  tapSnapRadius: 14,
  segmentHandleLength: 10,
  segmentHandleThickness: 4,
  connectionHitTolerance: 6,
  borderHitTolerance: 6,
  fontFamily: '"IBM Plex Mono", monospace',
  cornerRadius: 2,
  paddingX: 12,
  paddingY: 9,
  titleFontSize: 12,
  titleHeight: 14,
  boxLabelFontSize: 14,
  boxLabelHeight: 16,
  contentGap: 6,
  textFontSize: 18,
  textHeight: 18,
  unitFontSize: 12,
  unitGap: 6,
  minWidth: 104,
  resizeHandleSize: 7,
  resizeHandleHitStroke: 10,
  resizeEdgeHitThickness: 8,
} as const;

export const WIDGET_MIN_HEIGHT =
  SCHEMATIC_STYLE.paddingY * 2 +
  SCHEMATIC_STYLE.titleHeight +
  SCHEMATIC_STYLE.contentGap +
  SCHEMATIC_STYLE.textHeight;

export const WIDGET_COMPACT_MIN_WIDTH = 64;

export const RESIZE_HANDLES: readonly ResizeHandleSpec[] = [
  { id: "n", xSign: 0, ySign: -1, cursor: "ns-resize" },
  { id: "s", xSign: 0, ySign: 1, cursor: "ns-resize" },
  { id: "w", xSign: -1, ySign: 0, cursor: "ew-resize" },
  { id: "e", xSign: 1, ySign: 0, cursor: "ew-resize" },
  { id: "nw", xSign: -1, ySign: -1, cursor: "nwse-resize" },
  { id: "ne", xSign: 1, ySign: -1, cursor: "nesw-resize" },
  { id: "sw", xSign: -1, ySign: 1, cursor: "nesw-resize" },
  { id: "se", xSign: 1, ySign: 1, cursor: "nwse-resize" },
];

export const ARROW_NUDGE_STEP = 1;
export const ARROW_NUDGE_SHIFT_STEP = 10;
export const PASTE_OFFSET_STEP = 20;
export const HISTORY_LIMIT = 100;
export const HISTORY_COALESCE_MS = 500;
export const SNAP_THRESHOLD_PX = 4;
export const GUIDE_ANCHOR_RADIUS_PX = 2.25;
export const ARROW_GUIDE_HIDE_MS = 900;

export function clampRounded(value: number, min: number, max: number, decimals = 0): number | null {
  if (!Number.isFinite(value)) return null;
  const clamped = Math.max(min, Math.min(max, value));
  if (decimals === 0) return Math.round(clamped);
  const scale = 10 ** decimals;
  return Math.round(clamped * scale) / scale;
}

export const clampWidgetDimension = (v: number, min = LIMITS.assetMinSize) =>
  clampRounded(v, min, LIMITS.widgetMaxSize);
export const clampBorderWidth = (v: number) => clampRounded(v, ...LIMITS.borderWidth, 2);
export const clampBorderRadius = (v: number) => clampRounded(v, ...LIMITS.borderRadius, 2);
export const clampLabelSize = (v: number) => clampRounded(v, ...LIMITS.labelSize);
export const clampConnectionWidth = (v: number) => clampRounded(v, ...LIMITS.connectionWidth, 2);

export function normalizeRotation(value: number): number | null {
  if (!Number.isFinite(value)) return null;
  const rounded = Math.round(value) % 360;
  return rounded < 0 ? rounded + 360 : rounded === 0 ? 0 : rounded;
}

const roundEvenDimension = (v: number) => Math.max(LIMITS.assetMinSize, Math.round(v / 2) * 2);

export function resolveWidgetSymbol(w: SchematicWidget | undefined): CompiledSchematicSymbol | undefined {
  if (!w || w.kind !== "asset" || w.asset === "box") return undefined;
  if (w.symbol) return getInlineCompiledSymbol(w.symbol);
  return getSymbolById(w.asset);
}

export function getSymbolDimensions(
  sym: Pick<CompiledSchematicSymbol, "baseWidth" | "baseHeight" | "alignment">,
  size: ValueSizePreset,
  orientation: ValveOrientation = DEFAULTS.valveOrientation,
  rotation?: ValveRotation,
): { width: number; height: number } {
  const scale = VALVE_SIZE_PX[size] / SCHEMATIC_STYLE.valveBaseSize;
  const baseW =
    sym.baseWidth === SCHEMATIC_STYLE.valveBaseSize
      ? VALVE_SIZE_PX[size]
      : roundEvenDimension(sym.baseWidth * scale);
  const baseH =
    sym.baseHeight === sym.baseWidth
      ? baseW
      : roundEvenDimension(sym.baseHeight * scale);
  const deg =
    rotation !== undefined
      ? (normalizeRotation(rotation) ?? 0)
      : sym.alignment === "axis" && orientation === "vertical"
        ? 90
        : 0;
  if (deg === 0 || deg === 180) return { width: baseW, height: baseH };
  if (deg === 90 || deg === 270) return { width: baseH, height: baseW };
  const rad = (deg * Math.PI) / 180;
  const c = Math.abs(Math.cos(rad));
  const s = Math.abs(Math.sin(rad));
  return {
    width: roundEvenDimension(baseW * c + baseH * s),
    height: roundEvenDimension(baseW * s + baseH * c),
  };
}

export function getValveDimensions(
  asset: ValveAsset,
  size: ValueSizePreset,
  orientation: ValveOrientation = DEFAULTS.valveOrientation,
  rotation?: ValveRotation,
): { width: number; height: number } {
  const sym = getSymbolById(asset);
  if (!sym) {
    const px = VALVE_SIZE_PX[size];
    return { width: px, height: px };
  }
  return getSymbolDimensions(sym, size, orientation, rotation);
}

export const isAspectLockedWidget = (w: SchematicWidget) => Boolean(resolveWidgetSymbol(w));

export function getDefaultSymbolStrokeWidth(
  width: number,
  height: number,
  sym?: Pick<CompiledSchematicSymbol, "baseWidth" | "baseHeight" | "defaultStrokeWidth">,
  rotationDeg = 0,
): number {
  const deg = normalizeRotation(rotationDeg) ?? 0;
  let base: number = SCHEMATIC_STYLE.valveBaseSize;
  if (sym) {
    if (deg % 90 === 0) {
      base = Math.max(sym.baseWidth, sym.baseHeight);
    } else {
      const rad = (deg * Math.PI) / 180;
      const c = Math.abs(Math.cos(rad));
      const s = Math.abs(Math.sin(rad));
      base = Math.max(sym.baseWidth * c + sym.baseHeight * s, sym.baseWidth * s + sym.baseHeight * c);
    }
  }
  const baseSw = sym ? sym.defaultStrokeWidth : SCHEMATIC_STYLE.valveStrokeWidth;
  return Math.round(baseSw * (Math.max(width, height) / base) * 100) / 100;
}

export const getDefaultValveStrokeWidth = (width: number, height: number, asset?: ValveAsset) =>
  getDefaultSymbolStrokeWidth(width, height, asset ? getSymbolById(asset) : undefined);

export const isInteractiveValveWidget = (w: SchematicWidget | null | undefined): w is SchematicAssetWidget =>
  Boolean(w && w.kind === "asset" && resolveWidgetSymbol(w)?.interactiveState === "valve");

export const isToggleWidget = (w: SchematicWidget | null | undefined): w is SchematicToggleWidget =>
  Boolean(w && w.kind === "toggle");

export const isSequenceWidget = (w: SchematicWidget | null | undefined): w is SchematicSequenceWidget =>
  Boolean(w && w.kind === "sequence");

export const isChannelWidget = (w: SchematicWidget | null | undefined): w is SchematicChannelWidget =>
  Boolean(w && w.kind !== "asset" && w.kind !== "label" && w.kind !== "toggle" && w.kind !== "sequence");

export const getWidgetToggleLeft = (w: SchematicToggleWidget): string =>
  w.leftLabel ?? DEFAULTS.toggleLeftLabel;

export const getWidgetToggleRight = (w: SchematicToggleWidget): string =>
  w.rightLabel ?? DEFAULTS.toggleRightLabel;

export const getWidgetToggleValue = (w: SchematicToggleWidget): ToggleSide =>
  w.value ?? DEFAULTS.toggleValue;

export const getWidgetSequenceSubtitle = (w: SchematicSequenceWidget): string =>
  w.subtitle ?? DEFAULTS.sequenceSubtitle;

export const getWidgetSequenceState = (w: SchematicSequenceWidget): SequenceState =>
  w.state ?? DEFAULTS.sequenceState;

export const getWidgetValveState = (w: SchematicAssetWidget): ValveState =>
  w.valveState ?? DEFAULTS.valveState;

export const getWidgetMirror = (w: SchematicAssetWidget): boolean => Boolean(w.mirror);

export const getWidgetValveRotation = (w: SchematicAssetWidget): number => {
  const sym = resolveWidgetSymbol(w);
  if (!sym) return 0;
  if (typeof w.rotation === "number" && Number.isFinite(w.rotation)) {
    return normalizeRotation(w.rotation) ?? 0;
  }
  return w.orientation === "vertical" ? 90 : 0;
};

export const getWidgetValveOrientation = (w: SchematicAssetWidget): ValveOrientation => {
  const rot = getWidgetValveRotation(w);
  return rot === 90 || rot === 270 ? "vertical" : "horizontal";
};

export function getWidgetValveSize(w: SchematicAssetWidget): ValueSizePreset | null {
  const sym = resolveWidgetSymbol(w);
  if (!sym) return null;
  const ori = getWidgetValveOrientation(w);
  const rot = getWidgetValveRotation(w);
  for (const preset of VALUE_SIZE_PRESETS) {
    const dim = getSymbolDimensions(sym, preset.value, ori, rot);
    if (dim.width === w.width && dim.height === w.height) return preset.value;
  }
  return null;
}

export function getWidgetDefaultPortT(
  w: SchematicWidget | undefined,
  side: ConnectionSide,
): number {
  const sym = resolveWidgetSymbol(w);
  if (!sym || (sym.pinchX === 0.5 && sym.pinchY === 0.5)) return 0.5;
  const asset = w as SchematicAssetWidget;
  const rot = getWidgetValveRotation(asset);
  if (rot % 90 !== 0) return 0.5;
  const px = getWidgetMirror(asset) ? 1 - sym.pinchX : sym.pinchX;
  const py = sym.pinchY;
  const [u, v] =
    rot === 90
      ? [1 - py, px]
      : rot === 180
        ? [1 - px, 1 - py]
        : rot === 270
          ? [py, 1 - px]
          : [px, py];
  return side === "top" || side === "bottom" ? u : v;
}

// Default-resolving widget & connection property accessors
export const getWidgetLabelSize = (w: SchematicAssetWidget) => w.labelSize ?? SCHEMATIC_STYLE.boxLabelFontSize;
export const getWidgetLabel = (w: SchematicWidget) =>
  w.kind === "asset"
    ? (w.label ?? "")
    : w.kind === "label"
      ? (w.label ?? "Label")
      : w.kind === "toggle"
        ? (w.label ?? "")
        : w.kind === "sequence"
          ? (w.label ?? DEFAULTS.sequenceLabel)
          : (w.title ?? "");
export const getWidgetShowLabel = (w: SchematicWidget) =>
  w.kind === "asset"
    ? w.asset === "box"
      ? Boolean(w.showLabel)
      : w.showLabel !== false
    : w.kind === "label"
      ? true
      : w.showLabel !== false;
export const getWidgetLabelPosition = (w: SchematicAssetWidget) => w.labelPosition ?? DEFAULTS.labelPosition;
export const getWidgetLabelDirection = (w: SchematicLabelWidget) => w.direction ?? DEFAULTS.labelDirection;
export const getWidgetTextAlign = (w: SchematicChannelWidget) => w.align ?? DEFAULTS.textAlign;
export const getWidgetValueSize = (
  w: SchematicChannelWidget | SchematicLabelWidget | SchematicToggleWidget | SchematicSequenceWidget,
) => w.size ?? DEFAULTS.valueSize;
export const getWidgetFillColor = (w: SchematicWidget) =>
  w.kind === "asset" ? (w.fillColor ?? null) : (w.fillColor ?? SCHEMATIC_STYLE.background);
export const getWidgetStrokeColor = (w: SchematicWidget) => w.strokeColor ?? SCHEMATIC_STYLE.boxStroke;
export const getWidgetBorderWidth = (w: SchematicWidget) => {
  if (w.kind !== "asset") return w.borderWidth ?? 0;
  if (w.borderWidth !== undefined) return w.borderWidth;
  const sym = resolveWidgetSymbol(w);
  return sym ? getDefaultSymbolStrokeWidth(w.width, w.height, sym, getWidgetValveRotation(w)) : SCHEMATIC_STYLE.boxBorderWidth;
};
export const getWidgetBorderRadius = (w: SchematicWidget) => w.borderRadius ?? SCHEMATIC_STYLE.cornerRadius;
export const getWidgetPortRadius = (w: SchematicWidget | undefined) => {
  if (!w || (w.kind === "label" && getWidgetLabelDirection(w) !== "center")) return 0;
  if (w.kind === "asset") {
    const sym = resolveWidgetSymbol(w);
    if (sym) return sym.circularPorts ? Math.min(w.width, w.height) / 2 : 0;
  }
  return getWidgetBorderRadius(w);
};

export const getConnectionLineStyle = (c: SchematicConnection) => c.lineStyle ?? DEFAULTS.lineStyle;
export const getConnectionArrow = (c: SchematicConnection) => c.arrow ?? DEFAULTS.arrow;
export const getConnectionStrokeColor = (c: SchematicConnection) =>
  c.strokeColor ?? SCHEMATIC_STYLE.connectionStroke;
export const getConnectionStrokeWidth = (c: SchematicConnection) =>
  c.strokeWidth ?? SCHEMATIC_STYLE.connectionWidth;
export const getConnectionLabel = (c: SchematicConnection) => c.label ?? "";
export const getConnectionShowLabel = (c: SchematicConnection) => c.showLabel !== false;
export const getConnectionLabelSize = (c: SchematicConnection) =>
  c.labelSize ?? SCHEMATIC_STYLE.connectionLabelFontSize;
