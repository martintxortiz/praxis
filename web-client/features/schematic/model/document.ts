import type { SerializedDockview } from "dockview";
import { clamp, isFiniteNumber, isRecord, isText, randomId, roundTo, uniqueById } from "../../../lib/values.ts";
import { symbolLibrary } from "../symbols/library.ts";
import { saveSymbol, stepFrame } from "../symbols/symbol.ts";
import { readOldChart } from "../widgets/chart.ts";
import { definitionOf, isWidgetKind, rectOf, type Widget, type WidgetKind } from "../widgets/registry.ts";
import { symbolOf } from "../widgets/symbol.ts";
import { areJoinable, connectionFields, connectionTest, dropBrokenConnections, isTap, type Connection, type ConnectionEnd } from "./connection.ts";
import { isSameValue, readFields, savedFields } from "./fields.ts";
import { SIDES, translate, unionRects, type Point } from "./geometry.ts";
import { LIMITS, SIZE_LENGTH } from "./style.ts";
import { STEP } from "./steps.ts";
import { flowOf, widgetEnd } from "./ports.ts";

export interface SchematicDocument {
  readonly widgets: readonly Widget[];
  readonly connections: readonly Connection[];
  readonly layout?: GridLayout;
}

export type GridLayout = SerializedDockview["grid"];

export interface SavedSchematic {
  readonly components: readonly Record<string, unknown>[];
  readonly connections: readonly Record<string, unknown>[];
  readonly layout?: GridLayout;
}

export function readDocument(content: Readonly<Record<string, unknown>>): { document: SchematicDocument; skipped: number } {
  const savedWidgets = Array.isArray(content.components) ? content.components : [];
  const savedConnections = Array.isArray(content.connections) ? content.connections : [];
  const widgets = uniqueById(savedWidgets.map(readWidget));
  const byId = new Map(widgets.map((w) => [w.id, w]));
  const connections = uniqueById(savedConnections.map((raw) => readConnection(raw, byId)));
  const document = { widgets, connections: dropBrokenConnections(connections, new Set(byId.keys())), ...readLayout(content.layout) };
  return {
    document,
    skipped: savedWidgets.length + savedConnections.length - document.widgets.length - document.connections.length,
  };
}

export const saveDocument = ({ widgets, connections, layout }: SchematicDocument): SavedSchematic => ({
  components: widgets.map(saveWidget),
  connections: connections.map(saveConnection),
  ...(layout && { layout }),
});

const readLayout = (raw: unknown): { layout?: GridLayout } => (isRecord(raw) && isRecord(raw.root) ? { layout: raw as unknown as GridLayout } : {});

const readPosition = (value: number) => clamp(value, ...LIMITS.position);

function readWidget(raw: unknown): Widget | null {
  if (!isRecord(raw)) return null;
  const { kind: savedKind = "channel", asset, symbol, title, borderWidth, orientation } = raw;
  const kind = savedKind === "asset" ? (asset === "box" ? "box" : "symbol") : savedKind;
  if (!isText(raw.id) || !isFiniteNumber(raw.x) || !isFiniteNumber(raw.y) || !isWidgetKind(kind)) return null;

  const definition = definitionOf(kind);
  const values = {
    ...raw,
    strokeWidth: borderWidth,
    label: kind === "channel" ? title : raw.label,
    symbolId: asset,
    embedded: symbol,
    curves: raw.curves ?? [raw],
    rotation: raw.rotation ?? (orientation === "vertical" ? 90 : 0),
    ...(kind === "chart" && readOldChart(raw)),
  };
  const isSize = (value: unknown) => (isFiniteNumber(value) && value > 0 ? Math.min(value, LIMITS.widgetSize[1]) : undefined);
  const base = { id: raw.id, kind, x: readPosition(raw.x), y: readPosition(raw.y), width: isSize(raw.width), height: isSize(raw.height) };
  const widget = { ...base, ...readFields(definition.fields, values) } as Widget;
  return (definition.isUsable?.(widget) ?? true) ? widget : null;
}

function saveWidget(widget: Widget): Record<string, unknown> {
  const { id, kind, x, y, width, height } = widget;
  const { strokeWidth, symbolId, label, ...fields } = savedFields(definitionOf(kind).fields, widget);
  if (widget.kind === "symbol") delete fields.embedded;
  const saved = { ...fields, id, x, y, width, height, borderWidth: strokeWidth };
  switch (widget.kind) {
    case "box":
      return { ...saved, kind: "asset", asset: "box", label };
    case "symbol":
      return {
        ...saved,
        kind: "asset",
        asset: symbolId,
        label,
        symbol: widget.embedded ? saveSymbol(widget.embedded) : undefined,
      };
    case "channel":
      return { ...saved, channel: widget.channel, title: label };
    default:
      return { ...saved, kind, label };
  }
}

function readConnection(raw: unknown, widgets: ReadonlyMap<string, Widget>): Connection | null {
  if (!isRecord(raw) || !isText(raw.id)) return null;
  const from = readEnd(raw.from, widgets),
    to = readEnd(raw.to, widgets);
  if (!from || !to || !areJoinable(from, to)) return null;
  return { kind: "connection", id: raw.id, from, to, waypoints: readWaypoints(raw.waypoints), ...readFields(connectionFields, raw) };
}

function saveConnection(connection: Connection): Record<string, unknown> {
  const { id, waypoints } = connection;
  const saveEnd = (end: ConnectionEnd) => (isTap(end) ? { kind: "tap", ...end } : end);
  return { ...savedFields(connectionFields, connection), id, from: saveEnd(connection.from), to: saveEnd(connection.to), waypoints };
}

function readEnd(raw: unknown, widgets: ReadonlyMap<string, Widget>): ConnectionEnd | null {
  if (!isRecord(raw)) return null;
  if (raw.kind === "tap") {
    if (!isText(raw.connectionId) || !isFiniteNumber(raw.t)) return null;
    return { connectionId: raw.connectionId, t: clamp(roundTo(raw.t, 6), 0.001, 0.999) };
  }
  const widget = isText(raw.widgetId) ? widgets.get(raw.widgetId) : undefined;
  const side = SIDES.find((s) => s === raw.side);
  if (!widget || !side) return null;
  return widgetEnd(widget, side, isFiniteNumber(raw.t) ? raw.t : undefined);
}

function readWaypoints(raw: unknown): Point[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const points = raw.flatMap((p) =>
    isRecord(p) && isFiniteNumber(p.x) && isFiniteNumber(p.y) ? [{ x: roundTo(readPosition(p.x), 2), y: roundTo(readPosition(p.y), 2) }] : [],
  );
  return points.length === raw.length ? points : undefined;
}

export function createWidget(kind: WidgetKind, center: Point, values: Readonly<Record<string, unknown>> = {}): Widget {
  const definition = definitionOf(kind);
  const widget = {
    id: randomId(),
    kind,
    x: 0,
    y: 0,
    ...readFields(definition.fields, { ...definition.initial, ...values }),
  } as Widget;
  const { width, height } = rectOf(widget);
  const flow = flowOf(widget);
  return { ...widget, x: Math.round(center.x - width * flow.x), y: Math.round(center.y - height * flow.y) };
}

export function createSymbolWidget(symbolId: string, center: Point): Widget | null {
  const symbol = symbolLibrary.get(symbolId);
  if (!symbol) return null;
  const embedded = symbolLibrary.isCustom(symbolId) ? saveSymbol(symbol) : undefined;
  return createWidget("symbol", center, { symbolId, embedded, ...stepFrame(symbol, SIZE_LENGTH.md) });
}

const COLUMN_GAP = STEP;

export function createChannelWidgets(channels: readonly { readonly key: string; readonly name: string }[], center: Point): Widget[] {
  let top: number | null = null;
  return channels.map(({ key, name }) => {
    const widget = createWidget("channel", center, { channel: key, label: name });
    const y: number = top ?? widget.y;
    top = y + rectOf(widget).height + COLUMN_GAP;
    return { ...widget, y };
  });
}

export const createConnection = (from: ConnectionEnd, to: ConnectionEnd): Connection => ({
  kind: "connection",
  id: randomId(),
  from,
  to,
  ...readFields(connectionFields, {}),
});

type KeysOf<T> = T extends unknown ? keyof T : never;
type ValueOf<T, K extends PropertyKey> = T extends unknown ? (K extends keyof T ? T[K] : never) : never;

export type SchematicItem = Widget | Connection;

export function nameOf(item: SchematicItem): string {
  if (item.kind === "connection") return "Connection";
  return (item.kind === "symbol" && symbolOf(item)?.name) || definitionOf(item.kind).name;
}
export type ItemPatch = { readonly [K in KeysOf<SchematicItem>]?: ValueOf<SchematicItem, K> };
export type PatchSource = ItemPatch | ((item: SchematicItem) => ItemPatch);

function patchItem<T extends SchematicItem>(item: T, patch: ItemPatch): T {
  let next: SchematicItem;
  if (item.kind === "connection") {
    next = { ...item, ...readFields(connectionFields, patch, item) };
  } else {
    const definition = definitionOf(item.kind);
    const edited = { ...item, ...readFields(definition.fields, patch, item) } as Widget;
    next = { ...edited, ...definition.afterEdit?.(item, edited, patch) } as Widget;
  }
  const isUnchanged = Object.entries(next).every(([key, value]) => isSameValue(value, item[key as keyof T]));
  return isUnchanged ? item : (next as T);
}

export function patchDocument(document: SchematicDocument, ids: ReadonlySet<string>, patch: PatchSource): SchematicDocument {
  const apply = <T extends SchematicItem>(items: readonly T[]) =>
    mapChanged(items, (item) => (ids.has(item.id) ? patchItem(item, typeof patch === "function" ? patch(item) : patch) : item));
  return withChanges(document, { ...document, widgets: apply(document.widgets), connections: apply(document.connections) });
}

export function mapChanged<T>(items: readonly T[], change: (item: T) => T): readonly T[] {
  const next = items.map(change);
  return next.some((item, i) => item !== items[i]) ? next : items;
}

export const withChanges = (document: SchematicDocument, next: SchematicDocument) =>
  next.widgets === document.widgets && next.connections === document.connections ? document : next;

export function moveWidgets(document: SchematicDocument, ids: ReadonlySet<string>, by: Point): SchematicDocument {
  if (by.x === 0 && by.y === 0) return document;
  const isMoving = connectionTest(document.connections, (id) => ids.has(id), "every");
  return withChanges(document, {
    ...document,
    widgets: mapChanged(document.widgets, (w) => (ids.has(w.id) ? { ...w, ...translate(w, by) } : w)),
    connections: mapChanged(document.connections, (c) =>
      c.waypoints && isMoving(c.from) && isMoving(c.to) ? { ...c, waypoints: c.waypoints.map((p) => translate(p, by)) } : c,
    ),
  });
}

export const resetWaypoints = (connections: readonly Connection[], ids: ReadonlySet<string>) =>
  mapChanged(connections, (c) => (ids.has(c.id) && c.waypoints ? { ...c, waypoints: undefined } : c));

export type StackingMove = "front" | "forward" | "backward" | "back";

export function reorder(widgets: readonly Widget[], ids: ReadonlySet<string>, move: StackingMove): readonly Widget[] {
  const { canRaise, canLower } = stackingOptions(widgets, ids);
  const isUp = move === "front" || move === "forward";
  if (isUp ? !canRaise : !canLower) return widgets;
  if (move === "front" || move === "back") {
    const chosen = widgets.filter((w) => ids.has(w.id));
    const others = widgets.filter((w) => !ids.has(w.id));
    return isUp ? [...others, ...chosen] : [...chosen, ...others];
  }
  const next = isUp ? widgets.toReversed() : [...widgets];
  for (let i = 1; i < next.length; i++) {
    if (ids.has(next[i].id) && !ids.has(next[i - 1].id)) [next[i - 1], next[i]] = [next[i], next[i - 1]];
  }
  return isUp ? next.reverse() : next;
}

export function stackingOptions(widgets: readonly Widget[], ids: ReadonlySet<string>) {
  const isSelected = widgets.map((w) => ids.has(w.id));
  const firstSelected = isSelected.indexOf(true);
  const firstUnselected = isSelected.indexOf(false);
  return {
    canRaise: firstSelected >= 0 && isSelected.indexOf(false, firstSelected) >= 0,
    canLower: firstUnselected >= 0 && isSelected.lastIndexOf(true) > firstUnselected,
  };
}

export function copySelection({ widgets, connections }: SchematicDocument, ids: ReadonlySet<string>): SchematicDocument | null {
  const copied = widgets.filter((w) => ids.has(w.id));
  if (copied.length === 0) return null;
  return { widgets: copied, connections: dropBrokenConnections(connections, new Set(copied.map((w) => w.id))) };
}

export function cloneDocument({ widgets, connections }: SchematicDocument, offset: Point): SchematicDocument {
  const newIds = new Map([...widgets, ...connections].map(({ id }) => [id, randomId()]));
  const newId = (id: string) => newIds.get(id) ?? id;
  const move = (p: Point) => ({ x: Math.round(p.x + offset.x), y: Math.round(p.y + offset.y) });
  const cloneEnd = (end: ConnectionEnd) =>
    isTap(end) ? { ...end, connectionId: newId(end.connectionId) } : { ...end, widgetId: newId(end.widgetId) };
  return {
    widgets: widgets.map((w) => ({ ...w, ...move(w), id: newId(w.id) })),
    connections: connections.map((c) => ({
      ...c,
      id: newId(c.id),
      from: cloneEnd(c.from),
      to: cloneEnd(c.to),
      waypoints: c.waypoints?.map(move),
    })),
  };
}

export function offsetToCenter(copied: SchematicDocument, target: Point): Point {
  const bounds = unionRects(copied.widgets.map(rectOf)) ?? { ...target, width: 0, height: 0 };
  return { x: Math.round(target.x - bounds.x - bounds.width / 2), y: Math.round(target.y - bounds.y - bounds.height / 2) };
}
