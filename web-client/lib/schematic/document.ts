import type { DraggedChannel } from "../channel-dnd.ts";
import { normalizeHexColor } from "../color.ts";
import { unionRects } from "./geometry.ts";
import { getCardMetrics, measureLabelSize, measureWidgetSize } from "./metrics.ts";
import {
  cloneEndpoint,
  createTapGraphEvaluator,
  isTapEndpoint,
  normalizePortT,
  sameEndpoint,
} from "./ports.ts";
import {
  DEFAULTS,
  LIMITS,
  PASTE_OFFSET_STEP,
  SCHEMATIC_ASSETS,
  SCHEMATIC_ASSET_BY_ID,
  SCHEMATIC_STYLE,
  VALVE_SIZE_PX,
  clampBorderRadius,
  clampBorderWidth,
  clampConnectionWidth,
  clampLabelSize,
  clampWidgetDimension,
  getDefaultValveStrokeWidth,
  isConnectionArrow,
  isConnectionLineStyle,
  isConnectionSide,
  isLabelDirection,
  isLabelPosition,
  isSchematicShapeAsset,
  isTextAlign,
  isValueSizePreset,
  isValveOrientation,
  type ConnectionEndpoint,
  type Point,
  type Rect,
  type SchematicAssetType,
  type SchematicAssetWidget,
  type SchematicChannelWidget,
  type SchematicConnection,
  type SchematicConnectionPropertyPatch,
  type SchematicLabelWidget,
  type SchematicWidget,
  type SchematicWidgetPropertyPatch,
  type ZOrderOp,
} from "./types.ts";

const DROPPED_WIDGET_GAP = 10;

function setOpt<T extends object, K extends keyof T>(obj: T, key: K, value: T[K] | undefined): boolean {
  if (obj[key] === value) return false;
  if (value === undefined) delete obj[key];
  else obj[key] = value;
  return true;
}

function parseRange(raw: unknown, [min, max]: readonly [number, number], decimals = 2): number | undefined {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < min || raw > max) return undefined;
  if (decimals === 0) return Math.round(raw);
  const s = 10 ** decimals;
  return Math.round(raw * s) / s;
}

const isPositiveNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;

function parseSharedStyle(r: Record<string, unknown>, target: SchematicWidget) {
  if (typeof r.fillColor === "string") {
    const c = normalizeHexColor(r.fillColor);
    if (c) target.fillColor = c;
  }
  if (typeof r.strokeColor === "string") {
    const c = normalizeHexColor(r.strokeColor);
    if (c) target.strokeColor = c;
  }
  const bw = parseRange(r.borderWidth, LIMITS.borderWidth);
  if (bw !== undefined) target.borderWidth = bw;
  const br = parseRange(r.borderRadius, LIMITS.borderRadius);
  if (br !== undefined) target.borderRadius = br;
}

function parseSchematicWidget(raw: unknown): SchematicWidget | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || !r.id || typeof r.x !== "number" || !Number.isFinite(r.x) || typeof r.y !== "number" || !Number.isFinite(r.y)) {
    return null;
  }

  if (r.kind === "asset") {
    if (!isSchematicShapeAsset(r.asset) || !isPositiveNum(r.width) || !isPositiveNum(r.height)) return null;
    const w: SchematicAssetWidget = { id: r.id, kind: "asset", asset: r.asset, x: r.x, y: r.y, width: r.width, height: r.height };
    if (typeof r.label === "string" && r.label.length > 0) w.label = r.label;
    if (r.asset === "box") {
      if (r.showLabel === true) w.showLabel = true;
    } else if (r.showLabel === false) {
      w.showLabel = false;
    }
    if (isLabelPosition(r.labelPosition) && r.labelPosition !== DEFAULTS.labelPosition) w.labelPosition = r.labelPosition;
    const labelSize = parseRange(r.labelSize, LIMITS.labelSize, 0);
    if (labelSize !== undefined && labelSize !== SCHEMATIC_STYLE.boxLabelFontSize) w.labelSize = labelSize;
    if (r.asset === "flow-valve" && isValveOrientation(r.orientation) && r.orientation !== DEFAULTS.valveOrientation) {
      w.orientation = r.orientation;
    }
    parseSharedStyle(r, w);
    if (r.asset === "flow-valve") delete w.borderRadius;
    return w;
  }

  if (r.kind === "label") {
    const w: SchematicLabelWidget = { id: r.id, kind: "label", x: r.x, y: r.y };
    if (isPositiveNum(r.width)) w.width = r.width;
    if (isPositiveNum(r.height)) w.height = r.height;
    if (typeof r.label === "string") w.label = r.label;
    if (isLabelDirection(r.direction) && r.direction !== DEFAULTS.labelDirection) w.direction = r.direction;
    if (isValueSizePreset(r.size) && r.size !== DEFAULTS.valueSize) w.size = r.size;
    parseSharedStyle(r, w);
    return w;
  }

  if ((r.kind !== undefined && r.kind !== "channel") || typeof r.channel !== "string") return null;
  const w: SchematicChannelWidget = { id: r.id, channel: r.channel, x: r.x, y: r.y };
  if (isPositiveNum(r.width)) w.width = r.width;
  if (isPositiveNum(r.height)) w.height = r.height;
  if (typeof r.title === "string") w.title = r.title;
  if (r.showLabel === false) w.showLabel = false;
  if (typeof r.unit === "string") w.unit = r.unit;
  if (isTextAlign(r.align) && r.align !== DEFAULTS.textAlign) w.align = r.align;
  if (isValueSizePreset(r.size) && r.size !== DEFAULTS.valueSize) w.size = r.size;
  if (typeof r.precision === "number" && Number.isInteger(r.precision) && r.precision >= 0 && r.precision <= 20) {
    w.precision = r.precision;
  }
  parseSharedStyle(r, w);
  return w;
}

export function parseSchematicWidgets(raw: unknown): SchematicWidget[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const widgets: SchematicWidget[] = [];
  for (const item of raw) {
    const w = parseSchematicWidget(item);
    if (w && !seen.has(w.id)) {
      seen.add(w.id);
      widgets.push(w);
    }
  }
  return widgets;
}

function parseConnectionEndpoint(raw: unknown): ConnectionEndpoint | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (r.kind === "tap") {
    if (typeof r.connectionId !== "string" || !r.connectionId || typeof r.t !== "number" || !Number.isFinite(r.t)) return null;
    return { kind: "tap", connectionId: r.connectionId, t: Math.max(0.001, Math.min(0.999, Math.round(r.t * 10000) / 10000)) };
  }
  if ((r.kind !== undefined && r.kind !== "widget") || typeof r.widgetId !== "string" || !r.widgetId || !isConnectionSide(r.side)) {
    return null;
  }
  if (r.t !== undefined && (typeof r.t !== "number" || !Number.isFinite(r.t))) return null;
  const t = normalizePortT(r.t as number | undefined);
  return t !== undefined ? { widgetId: r.widgetId, side: r.side, t } : { widgetId: r.widgetId, side: r.side };
}

function parseWaypoints(raw: unknown): Point[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const pts: Point[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return undefined;
    const p = item as Record<string, unknown>;
    if (typeof p.x !== "number" || !Number.isFinite(p.x) || typeof p.y !== "number" || !Number.isFinite(p.y)) return undefined;
    pts.push({ x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 });
  }
  return pts;
}

/** O(V+E) 3-color DFS removing cyclic, dangling-tap, or orphan-widget connections. */
function filterValidConnectionGraph(
  connections: readonly SchematicConnection[],
  validWidgetIds?: ReadonlySet<string>,
): SchematicConnection[] {
  if (connections.length === 0) return connections as SchematicConnection[];
  const byId = new Map(connections.map((c) => [c.id, c]));
  const state = new Map<string, 1 | 2 | 3>(); // 1=visiting, 2=valid, 3=invalid

  const check = (id: string): boolean => {
    const st = state.get(id);
    if (st !== undefined) return st === 2;
    const conn = byId.get(id);
    if (!conn) {
      state.set(id, 3);
      return false;
    }
    state.set(id, 1);
    const epOk = (ep: ConnectionEndpoint) =>
      isTapEndpoint(ep) ? check(ep.connectionId) : !validWidgetIds || validWidgetIds.has(ep.widgetId);
    const ok = epOk(conn.from) && epOk(conn.to);
    state.set(id, ok ? 2 : 3);
    return ok;
  };

  const valid = connections.filter((c) => check(c.id));
  return valid.length === connections.length ? (connections as SchematicConnection[]) : valid;
}

export function parseSchematicConnections(raw: unknown, widgets?: readonly SchematicWidget[]): SchematicConnection[] {
  if (!Array.isArray(raw)) return [];
  const validWidgetIds = widgets ? new Set(widgets.map((w) => w.id)) : undefined;
  const seen = new Set<string>();
  const connections: SchematicConnection[] = [];

  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const r = item as Record<string, unknown>;
    if (typeof r.id !== "string" || !r.id || seen.has(r.id)) continue;
    const from = parseConnectionEndpoint(r.from);
    const to = parseConnectionEndpoint(r.to);
    if (!from || !to || sameEndpoint(from, to)) continue;
    if (isTapEndpoint(from) && isTapEndpoint(to) && from.connectionId === to.connectionId) continue;

    const conn: SchematicConnection = { id: r.id, from, to };
    if (isConnectionLineStyle(r.lineStyle) && r.lineStyle !== DEFAULTS.lineStyle) conn.lineStyle = r.lineStyle;
    if (isConnectionArrow(r.arrow) && r.arrow !== DEFAULTS.arrow) conn.arrow = r.arrow;
    if (typeof r.strokeColor === "string") {
      const c = normalizeHexColor(r.strokeColor);
      if (c && c !== SCHEMATIC_STYLE.connectionStroke) conn.strokeColor = c;
    }
    const w = parseRange(r.strokeWidth, LIMITS.connectionWidth);
    if (w !== undefined && w !== SCHEMATIC_STYLE.connectionWidth) conn.strokeWidth = w;
    if (typeof r.label === "string" && r.label.length > 0) conn.label = r.label;
    if (r.showLabel === false) conn.showLabel = false;
    const ls = parseRange(r.labelSize, LIMITS.labelSize, 0);
    if (ls !== undefined && ls !== SCHEMATIC_STYLE.connectionLabelFontSize) conn.labelSize = ls;
    const waypoints = parseWaypoints(r.waypoints);
    if (waypoints) conn.waypoints = waypoints;

    seen.add(conn.id);
    connections.push(conn);
  }
  return filterValidConnectionGraph(connections, validWidgetIds);
}

export function pruneOrphanConnections(
  connections: readonly SchematicConnection[],
  widgets: readonly SchematicWidget[],
): SchematicConnection[] {
  return connections.length === 0
    ? (connections as SchematicConnection[])
    : filterValidConnectionGraph(connections, new Set(widgets.map((w) => w.id)));
}

export function applyWidgetPropertyPatch(
  widgets: readonly SchematicWidget[],
  selectedIds: ReadonlySet<string>,
  patch: SchematicWidgetPropertyPatch,
): SchematicWidget[] {
  if (selectedIds.size === 0) return widgets as SchematicWidget[];
  const clearFill = patch.fillColor === "";
  const nextFill = patch.fillColor !== undefined && !clearFill ? normalizeHexColor(patch.fillColor) : null;
  const nextStroke = patch.strokeColor !== undefined ? normalizeHexColor(patch.strokeColor) : null;
  const nextBorder = patch.borderWidth !== undefined ? clampBorderWidth(patch.borderWidth) : null;
  const nextRadius = patch.borderRadius !== undefined ? clampBorderRadius(patch.borderRadius) : null;
  const nextLabelSize = patch.labelSize !== undefined ? clampLabelSize(patch.labelSize) : null;
  const nextWidth = patch.width !== undefined ? clampWidgetDimension(patch.width) : null;
  const nextHeight = patch.height !== undefined ? clampWidgetDimension(patch.height) : null;

  const hasFill = clearFill || nextFill !== null;
  const hasAlign = isTextAlign(patch.align);
  const hasDirection = isLabelDirection(patch.direction);
  const hasOrientation = isValveOrientation(patch.orientation);
  const hasSize = isValueSizePreset(patch.size);
  const hasLabelPos = isLabelPosition(patch.labelPosition);

  const patchStyle = (target: SchematicWidget, defaultFill: string | null, defaultBw: number, allowRadius = true) => {
    let c = false;
    if (hasFill) c = setOpt(target, "fillColor", clearFill || nextFill === defaultFill ? undefined : nextFill!) || c;
    if (nextStroke !== null) c = setOpt(target, "strokeColor", nextStroke === SCHEMATIC_STYLE.boxStroke ? undefined : nextStroke) || c;
    if (nextBorder !== null) c = setOpt(target, "borderWidth", Math.abs(nextBorder - defaultBw) < 1e-6 ? undefined : nextBorder) || c;
    if (allowRadius && nextRadius !== null) c = setOpt(target, "borderRadius", nextRadius === SCHEMATIC_STYLE.cornerRadius ? undefined : nextRadius) || c;
    return c;
  };

  let changed = false;
  const next = widgets.map((w) => {
    if (!selectedIds.has(w.id)) return w;

    if (w.kind === "asset") {
      const isValve = w.asset === "flow-valve";
      const u: SchematicAssetWidget = { ...w };
      let c = false;
      if (isValve) {
        if (hasSize) {
          const dim = VALVE_SIZE_PX[patch.size!];
          if (u.width !== dim || u.height !== dim) {
            const cx = u.x + u.width / 2;
            const cy = u.y + u.height / 2;
            u.x = Math.round(cx - dim / 2);
            u.y = Math.round(cy - dim / 2);
            u.width = dim;
            u.height = dim;
            c = true;
          }
        }
        if (hasOrientation) {
          c = setOpt(u, "orientation", patch.orientation === DEFAULTS.valveOrientation ? undefined : patch.orientation) || c;
        }
      } else {
        if (nextWidth !== null && u.width !== nextWidth) { u.width = nextWidth; c = true; }
        if (nextHeight !== null && u.height !== nextHeight) { u.height = nextHeight; c = true; }
      }
      const defaultBw = isValve ? getDefaultValveStrokeWidth(u.width, u.height) : SCHEMATIC_STYLE.boxBorderWidth;
      c = patchStyle(u, null, defaultBw, !isValve) || c;
      if (patch.label !== undefined) c = setOpt(u, "label", patch.label || undefined) || c;
      if (patch.showLabel !== undefined) {
        c = setOpt(u, "showLabel", isValve ? (patch.showLabel ? undefined : false) : patch.showLabel ? true : undefined) || c;
      }
      if (hasLabelPos) c = setOpt(u, "labelPosition", patch.labelPosition === DEFAULTS.labelPosition ? undefined : patch.labelPosition) || c;
      if (nextLabelSize !== null) c = setOpt(u, "labelSize", nextLabelSize === SCHEMATIC_STYLE.boxLabelFontSize ? undefined : nextLabelSize) || c;
      if (c) changed = true;
      return c ? u : w;
    }

    if (w.kind === "label") {
      const u: SchematicLabelWidget = { ...w };
      let c = patchStyle(u, SCHEMATIC_STYLE.background, 0);
      if (patch.label !== undefined && (u.label ?? "Label") !== patch.label) { u.label = patch.label; c = true; }
      if (hasDirection) c = setOpt(u, "direction", patch.direction === DEFAULTS.labelDirection ? undefined : patch.direction) || c;
      if (hasSize) {
        const val = patch.size === DEFAULTS.valueSize ? undefined : patch.size;
        if (setOpt(u, "size", val)) {
          const m = getCardMetrics(val);
          if (u.width !== undefined && u.width < m.compactMinWidth) delete u.width;
          if (u.height !== undefined && u.height < m.compactMinHeight) delete u.height;
          c = true;
        }
      }
      if (c) changed = true;
      return c ? u : w;
    }

    const u: SchematicChannelWidget = { ...w };
    let c = patchStyle(u, SCHEMATIC_STYLE.background, 0);
    if (patch.label !== undefined) c = setOpt(u, "title", patch.label || undefined) || c;
    if (patch.channel !== undefined) {
      const val = patch.channel.trim();
      if (u.channel !== val) { u.channel = val; c = true; }
    }
    if (patch.unit !== undefined) c = setOpt(u, "unit", patch.unit || undefined) || c;
    if (patch.showLabel !== undefined) {
      const val = patch.showLabel ? undefined : false;
      if (setOpt(u, "showLabel", val)) {
        if (val === undefined && u.height !== undefined && u.height < getCardMetrics(u.size).minHeight) delete u.height;
        c = true;
      }
    }
    if (hasAlign) c = setOpt(u, "align", patch.align === DEFAULTS.textAlign ? undefined : patch.align) || c;
    if (hasSize) {
      const val = patch.size === DEFAULTS.valueSize ? undefined : patch.size;
      if (setOpt(u, "size", val)) {
        const m = getCardMetrics(val);
        if (u.width !== undefined && u.width < (u.showLabel === false ? m.compactMinWidth : m.minWidth)) delete u.width;
        if (u.height !== undefined && u.height < (u.showLabel === false ? m.compactMinHeight : m.minHeight)) delete u.height;
        c = true;
      }
    }
    if (c) changed = true;
    return c ? u : w;
  });

  return changed ? next : (widgets as SchematicWidget[]);
}

export function applyConnectionPropertyPatch(
  connections: readonly SchematicConnection[],
  selectedIds: ReadonlySet<string>,
  patch: SchematicConnectionPropertyPatch,
): SchematicConnection[] {
  if (selectedIds.size === 0) return connections as SchematicConnection[];
  const nextLabelSize = patch.labelSize !== undefined ? clampLabelSize(patch.labelSize) : null;
  const nextStroke = patch.strokeColor !== undefined ? normalizeHexColor(patch.strokeColor) : null;
  const nextWidth = patch.strokeWidth !== undefined ? clampConnectionWidth(patch.strokeWidth) : null;

  let changed = false;
  const next = connections.map((conn) => {
    if (!selectedIds.has(conn.id)) return conn;
    const u: SchematicConnection = { ...conn };
    let c = false;
    if (patch.label !== undefined) c = setOpt(u, "label", patch.label || undefined) || c;
    if (patch.showLabel !== undefined) c = setOpt(u, "showLabel", patch.showLabel ? undefined : false) || c;
    if (nextLabelSize !== null) c = setOpt(u, "labelSize", nextLabelSize === SCHEMATIC_STYLE.connectionLabelFontSize ? undefined : nextLabelSize) || c;
    if (isConnectionLineStyle(patch.lineStyle)) c = setOpt(u, "lineStyle", patch.lineStyle === DEFAULTS.lineStyle ? undefined : patch.lineStyle) || c;
    if (isConnectionArrow(patch.arrow)) c = setOpt(u, "arrow", patch.arrow === DEFAULTS.arrow ? undefined : patch.arrow) || c;
    if (nextStroke !== null) c = setOpt(u, "strokeColor", nextStroke === SCHEMATIC_STYLE.connectionStroke ? undefined : nextStroke) || c;
    if (nextWidth !== null) c = setOpt(u, "strokeWidth", nextWidth === SCHEMATIC_STYLE.connectionWidth ? undefined : nextWidth) || c;
    if (c) changed = true;
    return c ? u : conn;
  });
  return changed ? next : (connections as SchematicConnection[]);
}

export function createConnection(
  from: ConnectionEndpoint,
  to: ConnectionEndpoint,
  makeId: () => string = () => `conn-${crypto.randomUUID()}`,
): SchematicConnection {
  return { id: makeId(), from: cloneEndpoint(from), to: cloneEndpoint(to) };
}

export function reverseConnections(
  connections: readonly SchematicConnection[],
  selectedIds: ReadonlySet<string>,
): SchematicConnection[] {
  if (selectedIds.size === 0) return connections as SchematicConnection[];
  let changed = false;
  const next = connections.map((c) => {
    if (!selectedIds.has(c.id)) return c;
    changed = true;
    return {
      ...c,
      from: cloneEndpoint(c.to),
      to: cloneEndpoint(c.from),
      ...(c.waypoints ? { waypoints: [...c.waypoints].reverse().map((p) => ({ ...p })) } : {}),
    };
  });
  return changed ? next : (connections as SchematicConnection[]);
}

export function resetConnectionWaypoints(
  connections: readonly SchematicConnection[],
  selectedIds: ReadonlySet<string>,
): SchematicConnection[] {
  if (selectedIds.size === 0) return connections as SchematicConnection[];
  let changed = false;
  const next = connections.map((c) => {
    if (!selectedIds.has(c.id) || !c.waypoints) return c;
    changed = true;
    const copy: SchematicConnection = { ...c };
    delete copy.waypoints;
    return copy;
  });
  return changed ? next : (connections as SchematicConnection[]);
}

export function translateInternalConnectionWaypoints(
  connections: readonly SchematicConnection[],
  movedWidgetIds: ReadonlySet<string>,
  dx: number,
  dy: number,
): SchematicConnection[] {
  if ((dx === 0 && dy === 0) || movedWidgetIds.size === 0 || connections.length === 0) {
    return connections as SchematicConnection[];
  }
  const isFullyMoved = createTapGraphEvaluator(connections, (id) => movedWidgetIds.has(id), "every");
  let changed = false;
  const next = connections.map((c) => {
    if (!c.waypoints?.length || !isFullyMoved(c.id)) return c;
    changed = true;
    return { ...c, waypoints: c.waypoints.map((p) => ({ x: Math.round(p.x + dx), y: Math.round(p.y + dy) })) };
  });
  return changed ? next : (connections as SchematicConnection[]);
}

export function createWidgetFromAsset(
  asset: SchematicAssetType,
  world: Point,
  makeId: (asset: SchematicAssetType) => string = (a) =>
    a === "value" ? `widget-value-${crypto.randomUUID()}` : a === "label" ? `label-${crypto.randomUUID()}` : `asset-${a}-${crypto.randomUUID()}`,
): SchematicWidget {
  if (asset === "value") {
    const m = measureWidgetSize({ title: "Value", text: "00.0" });
    return { id: makeId("value"), channel: "", title: "Value", precision: 1, x: Math.round(world.x - m.width / 2), y: Math.round(world.y - m.height / 2) };
  }
  if (asset === "label") {
    const m = measureLabelSize({ text: "Label" });
    return { id: makeId("label"), kind: "label", label: "Label", x: Math.round(world.x - m.width / 2), y: Math.round(world.y - m.height / 2) };
  }
  const spec = SCHEMATIC_ASSET_BY_ID.get(asset) ?? SCHEMATIC_ASSETS[0];
  return {
    id: makeId(asset),
    kind: "asset",
    asset,
    x: Math.round(world.x - spec.defaultWidth / 2),
    y: Math.round(world.y - spec.defaultHeight / 2),
    width: spec.defaultWidth,
    height: spec.defaultHeight,
  };
}

export function createWidgetsFromChannels(
  channels: readonly DraggedChannel[],
  world: Point,
  makeId: (channel: string) => string = (ch) => `widget-${ch}-${crypto.randomUUID()}`,
): SchematicWidget[] {
  let nextY = world.y;
  return channels.map((ch, i) => {
    const m = measureWidgetSize({ title: ch.name, text: "00.0" });
    const x = Math.round(world.x - m.width / 2);
    const y = i === 0 ? Math.round(nextY - m.height / 2) : Math.round(nextY);
    nextY = y + m.height + DROPPED_WIDGET_GAP;
    return { id: makeId(ch.key), channel: ch.key, title: ch.name, precision: 1, x, y };
  });
}

// Z-order helpers (array order = painter's order)

export function reorderItems<T extends { id: string }>(
  items: readonly T[],
  ids: ReadonlySet<string>,
  op: ZOrderOp,
): T[] {
  if (ids.size === 0 || items.length <= 1) return items as T[];
  if (op === "front" || op === "back") {
    const { canBringForward, canSendBackward } = getZOrderAvailability(items, ids);
    if (op === "front" && !canBringForward) return items as T[];
    if (op === "back" && !canSendBackward) return items as T[];
    const sel = items.filter((i) => ids.has(i.id));
    const rest = items.filter((i) => !ids.has(i.id));
    return op === "front" ? [...rest, ...sel] : [...sel, ...rest];
  }

  const next = [...items];
  let moved = false;
  if (op === "forward") {
    for (let i = next.length - 2; i >= 0; i--) {
      if (ids.has(next[i].id) && !ids.has(next[i + 1].id)) {
        [next[i], next[i + 1]] = [next[i + 1], next[i]];
        moved = true;
      }
    }
  } else {
    for (let i = 1; i < next.length; i++) {
      if (ids.has(next[i].id) && !ids.has(next[i - 1].id)) {
        [next[i - 1], next[i]] = [next[i], next[i - 1]];
        moved = true;
      }
    }
  }
  return moved ? next : (items as T[]);
}

export function getZOrderAvailability<T extends { id: string }>(
  items: readonly T[],
  ids: ReadonlySet<string>,
): { canBringForward: boolean; canSendBackward: boolean } {
  let seenSelected = false;
  let seenUnselected = false;
  let canBringForward = false;
  let canSendBackward = false;
  for (const item of items) {
    if (ids.has(item.id)) {
      seenSelected = true;
      if (seenUnselected) canSendBackward = true;
    } else {
      seenUnselected = true;
      if (seenSelected) canBringForward = true;
    }
  }
  return { canBringForward, canSendBackward };
}

// Clipboard & paste cloning

export interface SchematicClipboard {
  widgets: SchematicWidget[];
  connections?: SchematicConnection[];
  pasteCount: number;
  fromCut: boolean;
}

export function createClipboardSnapshot(
  widgets: readonly SchematicWidget[],
  selectedIds: ReadonlySet<string>,
  options?: { fromCut?: boolean; connections?: readonly SchematicConnection[] },
): SchematicClipboard | null {
  const selected = widgets.filter((w) => selectedIds.has(w.id));
  if (selected.length === 0) return null;
  const internalConnections = options?.connections
    ? pruneOrphanConnections(options.connections, selected).map((c) => ({
        ...c,
        from: cloneEndpoint(c.from),
        to: cloneEndpoint(c.to),
        ...(c.waypoints ? { waypoints: c.waypoints.map((p) => ({ ...p })) } : {}),
      }))
    : [];
  return {
    widgets: selected.map((w) => ({ ...w })),
    ...(internalConnections.length > 0 ? { connections: internalConnections } : {}),
    pasteCount: 0,
    fromCut: Boolean(options?.fromCut),
  };
}

export function cloneWidgetsForPaste(
  widgets: readonly SchematicWidget[],
  offset: Point,
  makeId: (w: SchematicWidget) => string = (w) =>
    w.kind === "asset" ? `asset-${w.asset}-${crypto.randomUUID()}` : w.kind === "label" ? `label-${crypto.randomUUID()}` : `widget-${w.channel || "value"}-${crypto.randomUUID()}`,
): SchematicWidget[] {
  return widgets.map((w) => ({ ...w, id: makeId(w), x: Math.round(w.x + offset.x), y: Math.round(w.y + offset.y) }));
}

export function cloneWidgetsForPasteAt(
  widgets: readonly SchematicWidget[],
  targetWorld: Point,
  measure: (w: SchematicWidget) => Rect,
  existingWidgets?: readonly SchematicWidget[],
  makeId?: (w: SchematicWidget) => string,
): SchematicWidget[] {
  const bounds = unionRects(widgets.map(measure));
  if (!bounds) return [];
  let dx = Math.round(targetWorld.x - (bounds.x + bounds.width / 2));
  let dy = Math.round(targetWorld.y - (bounds.y + bounds.height / 2));
  if (
    dx === 0 &&
    dy === 0 &&
    existingWidgets &&
    widgets.every((orig) => existingWidgets.some((w) => w.id === orig.id && w.x === orig.x && w.y === orig.y))
  ) {
    dx = dy = PASTE_OFFSET_STEP;
  }
  return cloneWidgetsForPaste(widgets, { x: dx, y: dy }, makeId);
}

export function cloneConnectionsForPaste(
  connections: readonly SchematicConnection[] | undefined,
  sourceWidgets: readonly SchematicWidget[],
  clonedWidgets: readonly SchematicWidget[],
  makeConnectionId: () => string = () => `conn-${crypto.randomUUID()}`,
): SchematicConnection[] {
  if (!connections?.length) return [];
  const len = Math.min(sourceWidgets.length, clonedWidgets.length);
  const dx = len > 0 ? clonedWidgets[0].x - sourceWidgets[0].x : 0;
  const dy = len > 0 ? clonedWidgets[0].y - sourceWidgets[0].y : 0;
  const widgetMap = new Map(sourceWidgets.slice(0, len).map((w, i) => [w.id, clonedWidgets[i].id]));
  const connMap = new Map(connections.map((c) => [c.id, makeConnectionId()]));

  const remap = (ep: ConnectionEndpoint): ConnectionEndpoint | null => {
    if (isTapEndpoint(ep)) {
      const nextId = connMap.get(ep.connectionId);
      return nextId ? { kind: "tap", connectionId: nextId, t: ep.t } : null;
    }
    const nextW = widgetMap.get(ep.widgetId);
    if (!nextW) return null;
    const t = normalizePortT(ep.t);
    return t !== undefined ? { widgetId: nextW, side: ep.side, t } : { widgetId: nextW, side: ep.side };
  };

  const result: SchematicConnection[] = [];
  for (const conn of connections) {
    const from = remap(conn.from);
    const to = remap(conn.to);
    const id = connMap.get(conn.id);
    if (!from || !to || !id) continue;
    result.push({
      ...conn,
      id,
      from,
      to,
      ...(conn.waypoints ? { waypoints: conn.waypoints.map((p) => ({ x: Math.round(p.x + dx), y: Math.round(p.y + dy) })) } : {}),
    });
  }
  return result;
}
