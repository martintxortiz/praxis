import { defineDragData } from "../../lib/drag-data.ts";
import { isRecord } from "../../lib/values.ts";
import { createSymbolWidget, createWidget } from "./model/document.ts";
import type { EditedType } from "./editing/editor.ts";
import type { Point } from "./model/geometry.ts";
import type { SchematicSymbol } from "./symbols/symbol.ts";
import { TILE_KINDS, WIDGETS, isWidgetKind, type Widget, type WidgetKind } from "./widgets/registry.ts";

export interface Asset {
  readonly kind: WidgetKind;
  readonly name: string;
  readonly folder: string;
  readonly symbol?: SchematicSymbol;
}

export function findAssets(type: EditedType, symbols: readonly SchematicSymbol[], query = ""): ReadonlyMap<string, readonly Asset[]> {
  const kinds: readonly Asset[] = Object.values(WIDGETS).filter(({ kind }) => (type === "grid" ? TILE_KINDS.includes(kind) : kind !== "symbol"));
  const fromLibrary = (type === "grid" ? [] : symbols).map((symbol): Asset => ({ kind: "symbol", name: symbol.name, folder: symbol.folder, symbol }));
  const text = query.trim().toLowerCase();
  const matches = ({ kind, name, folder, symbol }: Asset) => [name, folder, symbol?.id ?? kind].some((part) => part.toLowerCase().includes(text));
  return Map.groupBy([...kinds, ...fromLibrary].filter(matches), ({ folder }) => folder);
}

export interface DraggedAsset {
  readonly kind: WidgetKind;
  readonly symbolId?: string;
}

export const assetDrag = defineDragData<DraggedAsset>("application/x-praxis-asset", (raw) => {
  if (!isRecord(raw) || !isWidgetKind(raw.kind)) return null;
  return { kind: raw.kind, symbolId: typeof raw.symbolId === "string" ? raw.symbolId : undefined };
});

export const createAsset = ({ kind, symbolId }: DraggedAsset, center: Point): Widget | null =>
  kind === "symbol" ? createSymbolWidget(symbolId ?? "", center) : createWidget(kind, center);
