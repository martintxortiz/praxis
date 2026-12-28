import { clamp, isFiniteNumber, isRecord, roundTo, uniqueById } from "../../../lib/values.ts";
import { choice, flag, readFields, savedFields, text, type Field, type ValuesOf } from "../model/fields.ts";
import { centerOf, type Point, type Size } from "../model/geometry.ts";
import { parseSvg, type SvgDrawing } from "./svg.ts";

export const SYMBOL_ALIGNMENTS = ["axis", "cardinal", "corner", "none"] as const;

const optionalPoint: Field<Point | null> = {
  fallback: null,
  read: (raw) => (isRecord(raw) && isFiniteNumber(raw.x) && isFiniteNumber(raw.y) ? { x: roundTo(raw.x, 2), y: roundTo(raw.y, 2) } : undefined),
};
const interactiveState: Field<"valve" | null> = { fallback: null, read: (raw) => (raw === "valve" ? raw : undefined) };

const symbolFields = {
  name: text(),
  folder: text(),
  svg: text(),
  alignment: choice(SYMBOL_ALIGNMENTS, "axis"),
  flowOrigin: optionalPoint,
  circularPorts: flag(false),
  interactiveState,
};

export interface SchematicSymbol extends ValuesOf<typeof symbolFields> {
  readonly id: string;
  readonly drawing: SvgDrawing;
  readonly size: Size;
  readonly flow: Point;
  readonly defaultStrokeWidth: number;
  readonly previewViewBox: string;
}

const REFERENCE_SIZE = 40;
const MIN_SIZE = 16;
const MAX_SIZE = 64;
const roundUpToEven = (length: number) => Math.max(MIN_SIZE, Math.ceil((length - 1e-6) / 2) * 2);

export function readSymbol(raw: unknown): SchematicSymbol | null {
  if (!isRecord(raw) || typeof raw.id !== "string" || !isSymbolId(raw.id)) return null;
  const fields = readFields(symbolFields, raw);
  const name = fields.name.trim(),
    folder = fields.folder.trim();
  const drawing = parseSvg(fields.svg);
  if (!name || !folder || !drawing) return null;

  const { bounds } = drawing;
  const longest = Math.max(bounds.width, bounds.height, 1e-3);
  const scale = longest >= MIN_SIZE && longest <= MAX_SIZE ? 1 : REFERENCE_SIZE / longest;
  const size = { width: roundUpToEven(bounds.width * scale), height: roundUpToEven(bounds.height * scale) };
  const center = centerOf(bounds);
  const origin = fields.flowOrigin ?? center;
  const fraction = (originOffset: number, length: number, total: number) =>
    clamp((Math.max(0, originOffset) * scale + (total - length * scale) / 2) / total, 0.05, 0.95);
  const preview = Math.max(44, Math.ceil(longest + 4));

  return {
    ...fields,
    id: raw.id,
    name,
    folder,
    drawing,
    size,
    flow: {
      x: fraction(origin.x - bounds.x, bounds.width, size.width),
      y: fraction(origin.y - bounds.y, bounds.height, size.height),
    },
    defaultStrokeWidth: roundTo(drawing.strokeWidth * scale, 2),
    previewViewBox: [roundTo(center.x - preview / 2, 2), roundTo(center.y - preview / 2, 2), preview, preview].join(" "),
  };
}

export const saveSymbol = (symbol: SchematicSymbol) => ({ id: symbol.id, ...savedFields(symbolFields, symbol) });

export function readSymbolFile(raw: unknown): SchematicSymbol[] {
  const items = Array.isArray(raw) ? raw : isRecord(raw) && Array.isArray(raw.symbols) ? raw.symbols : [raw];
  return uniqueById(items.map(readSymbol));
}

export const saveSymbolFile = (symbols: Iterable<SchematicSymbol>) =>
  JSON.stringify({ version: 1, symbols: Array.from(symbols, saveSymbol) }, null, 2);

export function createSymbol(
  { svg, name, ...rest }: { svg: string; name?: string } & Partial<ValuesOf<typeof symbolFields>>,
  takenIds: ReadonlySet<string>,
): SchematicSymbol | null {
  const symbolName = name?.trim() || parseSvg(svg)?.title || "Custom Symbol";
  return readSymbol({ ...rest, folder: rest.folder?.trim() || "Custom", svg: svg.trim(), name: symbolName, id: uniqueId(symbolName, takenIds) });
}

const isSymbolId = (id: string) => /^[a-z0-9][a-z0-9_-]{0,63}$/.test(id) && id !== "box";

function uniqueId(name: string, takenIds: ReadonlySet<string>): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  const base = (isSymbolId(slug) ? slug : `symbol-${slug || "custom"}`).slice(0, 60);
  let id = base;
  for (let n = 2; takenIds.has(id); n++) id = `${base}-${n}`;
  return id;
}
