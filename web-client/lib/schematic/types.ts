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

export type SchematicShapeAsset = "box" | "flow-valve";
export type SchematicAssetType = SchematicShapeAsset | "value" | "label";
export type LabelPosition = "top" | "bottom" | "left" | "right";
export type LabelDirection = "left" | "center" | "right";
export type TextAlign = "left" | "center" | "right";
export type ValveOrientation = "horizontal" | "vertical";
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

export const isSchematicShapeAsset = makeGuard(["box", "flow-valve"] as const);
export const isLabelPosition = makeGuard(LABEL_POSITIONS.map((p) => p.value));
export const isLabelDirection = makeGuard(LABEL_DIRECTIONS.map((d) => d.value));
export const isTextAlign = makeGuard(TEXT_ALIGNMENTS.map((a) => a.value));
export const isValveOrientation = makeGuard(VALVE_ORIENTATIONS.map((o) => o.value));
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

export const SCHEMATIC_ASSETS: readonly SchematicAssetSpec[] = [
  { id: "box", name: "Box", folder: "Shapes", defaultWidth: 120, defaultHeight: 160 },
  { id: "label", name: "Label", folder: "Shapes", defaultWidth: 80, defaultHeight: 36 },
  { id: "value", name: "Value", folder: "Telemetry", defaultWidth: 104, defaultHeight: 56 },
  { id: "flow-valve", name: "Flow Valve", folder: "Valves", defaultWidth: VALVE_SIZE_PX.md, defaultHeight: VALVE_SIZE_PX.md },
];

export const SCHEMATIC_ASSET_BY_ID = new Map<string, SchematicAssetSpec>(
  SCHEMATIC_ASSETS.map((a) => [a.id, a]),
);

export const ASSET_DRAG_MIME = "application/x-praxis-asset";

export function isSchematicAssetType(value: unknown): value is SchematicAssetType {
  return typeof value === "string" && SCHEMATIC_ASSET_BY_ID.has(value);
}

export function filterAssetFolders(
  query: string,
  assets: readonly SchematicAssetSpec[] = SCHEMATIC_ASSETS,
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
  x: number;
  y: number;
  width: number;
  height: number;
  orientation?: ValveOrientation;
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

export type SchematicWidget =
  | SchematicChannelWidget
  | SchematicAssetWidget
  | SchematicLabelWidget;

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
  extraPoints?: Point[];
}

export const SCHEMATIC_STYLE = {
  surface: "#101010",
  background: "#1e1e1e",
  accent: "#325dcd",
  titleFill: "#a3a3a3",
  textFill: "#f5f5f5",
  unitFill: "#858585",
  boxStroke: "#ffffff",
  boxBorderWidth: 2,
  valveBaseSize: 40,
  valveStrokeWidth: 1.35,
  valveBarThickness: 3.4,
  connectionStroke: "#ffffff",
  connectionWidth: 1,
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

export const isAspectLockedWidget = (w: SchematicWidget) =>
  w.kind === "asset" && w.asset === "flow-valve";

export const getDefaultValveStrokeWidth = (width: number, height: number) =>
  Math.round(
    SCHEMATIC_STYLE.valveStrokeWidth *
      (Math.min(width, height) / SCHEMATIC_STYLE.valveBaseSize) *
      100,
  ) / 100;

export const getWidgetValveOrientation = (w: SchematicAssetWidget) =>
  w.orientation ?? DEFAULTS.valveOrientation;

export function getWidgetValveSize(w: SchematicAssetWidget): ValueSizePreset | null {
  if (w.width !== w.height) return null;
  for (const preset of VALUE_SIZE_PRESETS) {
    if (VALVE_SIZE_PX[preset.value] === w.width) return preset.value;
  }
  return null;
}

// Default-resolving widget & connection property accessors
export const getWidgetLabelSize = (w: SchematicAssetWidget) => w.labelSize ?? SCHEMATIC_STYLE.boxLabelFontSize;
export const getWidgetLabel = (w: SchematicWidget) =>
  w.kind === "asset" ? (w.label ?? "") : w.kind === "label" ? (w.label ?? "Label") : (w.title ?? "");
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
export const getWidgetValueSize = (w: SchematicChannelWidget | SchematicLabelWidget) =>
  w.size ?? DEFAULTS.valueSize;
export const getWidgetFillColor = (w: SchematicWidget) =>
  w.kind === "asset" ? (w.fillColor ?? null) : (w.fillColor ?? SCHEMATIC_STYLE.background);
export const getWidgetStrokeColor = (w: SchematicWidget) => w.strokeColor ?? SCHEMATIC_STYLE.boxStroke;
export const getWidgetBorderWidth = (w: SchematicWidget) =>
  w.kind === "asset"
    ? (w.borderWidth ??
      (w.asset === "flow-valve"
        ? getDefaultValveStrokeWidth(w.width, w.height)
        : SCHEMATIC_STYLE.boxBorderWidth))
    : (w.borderWidth ?? 0);
export const getWidgetBorderRadius = (w: SchematicWidget) => w.borderRadius ?? SCHEMATIC_STYLE.cornerRadius;
export const getWidgetPortRadius = (w: SchematicWidget | undefined) =>
  !w || (w.kind === "label" && getWidgetLabelDirection(w) !== "center")
    ? 0
    : w.kind === "asset" && w.asset === "flow-valve"
      ? Math.min(w.width, w.height) / 2
      : getWidgetBorderRadius(w);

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
