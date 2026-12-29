import { clamp, isRecord, roundTo, uniqueById } from "../../../lib/values.ts";
import { choice, flag, point, readFields, savedFields, text, type Field, type ValuesOf } from "../model/fields.ts";
import { LENGTH, centerOf, type Axis, type Point, type Size } from "../model/geometry.ts";
import { HALF_STEP, STEP, upToStep } from "../model/steps.ts";
import { parseSvg, type SvgDrawing } from "./svg.ts";

export const SYMBOL_ALIGNMENTS = ["axis", "cardinal", "corner", "none"] as const;

const interactiveState: Field<"valve" | null> = { fallback: null, read: (raw) => (raw === "valve" ? raw : undefined) };

const symbolFields = {
  name: text(),
  folder: text(),
  svg: text(),
  alignment: choice(SYMBOL_ALIGNMENTS, "axis"),
  flowOrigin: point(2),
  circularPorts: flag(false),
  interactiveState,
};

export interface SchematicSymbol extends ValuesOf<typeof symbolFields> {
  readonly id: string;
  readonly drawing: SvgDrawing;
  readonly size: Size;
  readonly flow: Point;
  readonly scale: number;
  readonly defaultStrokeWidth: number;
  readonly previewViewBox: string;
}

export const REFERENCE_SIZE = 40;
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
    scale,
    defaultStrokeWidth: roundTo(drawing.strokeWidth * scale, 2),
    previewViewBox: [roundTo(center.x - preview / 2, 2), roundTo(center.y - preview / 2, 2), preview, preview].join(" "),
  };
}

interface SymbolFrame extends Size {
  // Where the pipes of the symbol cross, as a fraction of its size.
  readonly flow: Point;
}

// The frame of a symbol on the grid. Its pipes cross on a grid line, and each side is whole steps away from there.
// The middle of an odd length lies between two grid lines, so there the sides are whole half steps away.
export function stepFrame({ drawing, flowOrigin, scale }: SchematicSymbol, length: number): SymbolFrame {
  const { bounds } = drawing;
  const origin = flowOrigin ?? centerOf(bounds);
  const unit = length % STEP === 0 ? HALF_STEP : HALF_STEP / 2;
  const reach = (distance: number) => Math.max(unit, upToStep((distance * scale * length) / REFERENCE_SIZE, unit));
  const along = (axis: Axis) => {
    const before = reach(origin[axis] - bounds[axis]);
    const total = upToStep(before + reach(bounds[axis] + bounds[LENGTH[axis]] - origin[axis]), HALF_STEP);
    return { total, flow: before / total };
  };
  const x = along("x"),
    y = along("y");
  return { width: x.total, height: y.total, flow: { x: x.flow, y: y.flow } };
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
