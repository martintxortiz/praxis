import symbolCatalogJson from "./symbol-catalog.json" with { type: "json" };
import { parseSvgSymbol, type ParsedSvgSymbol } from "./svg-symbol.ts";

export type SymbolAlignmentMode = "axis" | "cardinal" | "corner" | "none";
export type SymbolInteractiveStateMode = "valve";

export const SYMBOL_ALIGNMENT_MODES: readonly { value: SymbolAlignmentMode; label: string }[] = [
  { value: "axis", label: "Horizontal / Vertical" },
  { value: "cardinal", label: "4-Way (Up / Right / Down / Left)" },
  { value: "corner", label: "4-Way Corner" },
  { value: "none", label: "Fixed" },
];

const ALIGNMENT_SET = new Set<string>(SYMBOL_ALIGNMENT_MODES.map((m) => m.value));
export const isSymbolAlignmentMode = (v: unknown): v is SymbolAlignmentMode =>
  typeof v === "string" && ALIGNMENT_SET.has(v);

export interface SchematicSymbolDefinition {
  readonly id: string;
  readonly name: string;
  readonly folder: string;
  readonly svg: string;
  readonly alignment?: SymbolAlignmentMode;
  readonly flowOrigin?: { readonly x: number; readonly y: number };
  readonly circularPorts?: boolean;
  readonly interactiveState?: SymbolInteractiveStateMode;
}

export interface CompiledSchematicSymbol {
  readonly id: string;
  readonly name: string;
  readonly folder: string;
  readonly svg: string;
  readonly alignment: SymbolAlignmentMode;
  readonly flowOrigin?: { readonly x: number; readonly y: number };
  readonly circularPorts: boolean;
  readonly interactiveState?: SymbolInteractiveStateMode;
  readonly builtIn: boolean;
  readonly overridden: boolean;
  readonly parsed: ParsedSvgSymbol;
  readonly baseWidth: number;
  readonly baseHeight: number;
  readonly pinchX: number;
  readonly pinchY: number;
  readonly originX: number;
  readonly originY: number;
  readonly left: number;
  readonly right: number;
  readonly above: number;
  readonly below: number;
  readonly defaultStrokeWidth: number;
  readonly previewViewBox: string;
}

export const CUSTOM_SYMBOLS_STORAGE_KEY = "praxis:schematic-symbols";

const RESERVED_ASSET_IDS = new Set(["box", "label", "value", "toggle", "sequence"]);
const REFERENCE_SIZE = 40;
const MIN_SYMBOL_SIZE = 16;

const roundEven = (v: number) => Math.max(MIN_SYMBOL_SIZE, Math.ceil((v - 1e-6) / 2) * 2);

export function slugifySymbolId(raw: string): string {
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/\.svg$/i, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!slug || RESERVED_ASSET_IDS.has(slug)) return `symbol-${slug || "custom"}`;
  return slug;
}

export function isValidSymbolId(id: unknown): id is string {
  return (
    typeof id === "string" &&
    id.length > 0 &&
    id.length <= 64 &&
    /^[a-z0-9][a-z0-9_-]*$/.test(id) &&
    !RESERVED_ASSET_IDS.has(id)
  );
}

export function parseSymbolDefinition(raw: unknown): SchematicSymbolDefinition | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!isValidSymbolId(r.id)) return null;
  const name = typeof r.name === "string" ? r.name.trim() : "";
  const folder = typeof r.folder === "string" ? r.folder.trim() : "";
  const svg = typeof r.svg === "string" ? r.svg.trim() : "";
  if (!name || !folder || !svg || !parseSvgSymbol(svg)) return null;

  const def: {
    id: string;
    name: string;
    folder: string;
    svg: string;
    alignment?: SymbolAlignmentMode;
    flowOrigin?: { x: number; y: number };
    circularPorts?: boolean;
    interactiveState?: SymbolInteractiveStateMode;
  } = { id: r.id, name, folder, svg };

  if (isSymbolAlignmentMode(r.alignment) && r.alignment !== "axis") {
    def.alignment = r.alignment;
  }
  if (r.flowOrigin && typeof r.flowOrigin === "object" && !Array.isArray(r.flowOrigin)) {
    const fo = r.flowOrigin as Record<string, unknown>;
    if (typeof fo.x === "number" && Number.isFinite(fo.x) && typeof fo.y === "number" && Number.isFinite(fo.y)) {
      def.flowOrigin = { x: Math.round(fo.x * 100) / 100, y: Math.round(fo.y * 100) / 100 };
    }
  }
  if (r.circularPorts === true) def.circularPorts = true;
  if (r.interactiveState === "valve") def.interactiveState = "valve";
  return def;
}

export function stripCompiledSymbol(sym: CompiledSchematicSymbol): SchematicSymbolDefinition {
  return {
    id: sym.id,
    name: sym.name,
    folder: sym.folder,
    svg: sym.svg,
    ...(sym.alignment !== "axis" ? { alignment: sym.alignment } : {}),
    ...(sym.flowOrigin ? { flowOrigin: { x: sym.flowOrigin.x, y: sym.flowOrigin.y } } : {}),
    ...(sym.circularPorts ? { circularPorts: true } : {}),
    ...(sym.interactiveState ? { interactiveState: sym.interactiveState } : {}),
  };
}

export function compileSymbolDefinition(
  def: SchematicSymbolDefinition,
  options: { builtIn?: boolean; overridden?: boolean } = {},
): CompiledSchematicSymbol | null {
  const parsed = parseSvgSymbol(def.svg);
  if (!parsed) return null;

  const { minX, minY, maxX, maxY } = parsed.bounds;
  const rawW = Math.max(1e-3, maxX - minX);
  const rawH = Math.max(1e-3, maxY - minY);
  const maxRaw = Math.max(rawW, rawH);
  const unitScale = maxRaw >= MIN_SYMBOL_SIZE && maxRaw <= 64 ? 1 : REFERENCE_SIZE / maxRaw;

  const originX = def.flowOrigin ? def.flowOrigin.x : (minX + maxX) / 2;
  const originY = def.flowOrigin ? def.flowOrigin.y : (minY + maxY) / 2;
  const left = Math.max(0, originX - minX);
  const right = Math.max(0, maxX - originX);
  const above = Math.max(0, originY - minY);
  const below = Math.max(0, maxY - originY);

  const scaledW = rawW * unitScale;
  const scaledH = rawH * unitScale;
  const baseWidth = roundEven(scaledW);
  const baseHeight = roundEven(scaledH);
  const padX = (baseWidth - scaledW) / 2;
  const padY = (baseHeight - scaledH) / 2;
  const pinchX = Math.max(0.05, Math.min(0.95, (left * unitScale + padX) / baseWidth));
  const pinchY = Math.max(0.05, Math.min(0.95, (above * unitScale + padY) / baseHeight));

  const previewSpan = Math.max(44, Math.ceil(maxRaw + 4));
  const previewX = Math.round(((minX + maxX) / 2 - previewSpan / 2) * 100) / 100;
  const previewY = Math.round(((minY + maxY) / 2 - previewSpan / 2) * 100) / 100;

  return {
    id: def.id,
    name: def.name,
    folder: def.folder,
    svg: def.svg,
    alignment: def.alignment ?? "axis",
    ...(def.flowOrigin ? { flowOrigin: def.flowOrigin } : {}),
    circularPorts: Boolean(def.circularPorts),
    ...(def.interactiveState ? { interactiveState: def.interactiveState } : {}),
    builtIn: Boolean(options.builtIn),
    overridden: Boolean(options.overridden),
    parsed,
    baseWidth,
    baseHeight,
    pinchX,
    pinchY,
    originX,
    originY,
    left,
    right,
    above,
    below,
    defaultStrokeWidth: Math.round(parsed.defaultStrokeWidth * unitScale * 100) / 100,
    previewViewBox: `${previewX} ${previewY} ${previewSpan} ${previewSpan}`,
  };
}

export function createSymbolFromSvg(
  svg: string,
  options?: {
    id?: string;
    name?: string;
    folder?: string;
    alignment?: SymbolAlignmentMode;
    flowOrigin?: { x: number; y: number };
    circularPorts?: boolean;
    interactiveState?: SymbolInteractiveStateMode;
    existingIds?: ReadonlySet<string>;
  },
): SchematicSymbolDefinition | null {
  const parsed = parseSvgSymbol(svg);
  if (!parsed) return null;

  const baseName =
    options?.name?.trim() ||
    parsed.title ||
    "Custom Symbol";
  const baseId = slugifySymbolId(options?.id?.trim() || baseName);
  let id = baseId;
  if (options?.existingIds?.has(id)) {
    let n = 2;
    while (options.existingIds.has(`${baseId}-${n}`)) n++;
    id = `${baseId}-${n}`;
  }

  return parseSymbolDefinition({
    id,
    name: baseName,
    folder: options?.folder?.trim() || "Custom",
    svg: svg.trim(),
    alignment: options?.alignment ?? "axis",
    flowOrigin: options?.flowOrigin,
    circularPorts: options?.circularPorts,
    interactiveState: options?.interactiveState,
  });
}

export function parseSymbolCatalogJson(raw: unknown): SchematicSymbolDefinition[] {
  const items = Array.isArray(raw)
    ? raw
    : raw && typeof raw === "object" && Array.isArray((raw as Record<string, unknown>).symbols)
      ? ((raw as Record<string, unknown>).symbols as unknown[])
      : raw && typeof raw === "object"
        ? [raw]
        : [];
  const seen = new Set<string>();
  const out: SchematicSymbolDefinition[] = [];
  for (const item of items) {
    const def = parseSymbolDefinition(item);
    if (def && !seen.has(def.id)) {
      seen.add(def.id);
      out.push(def);
    }
  }
  return out;
}

export function exportSymbolsToJson(symbols: readonly SchematicSymbolDefinition[]): string {
  return JSON.stringify(
    {
      version: 1,
      symbols: symbols.map((s) => ({
        id: s.id,
        name: s.name,
        folder: s.folder,
        ...(s.alignment && s.alignment !== "axis" ? { alignment: s.alignment } : {}),
        ...(s.flowOrigin ? { flowOrigin: s.flowOrigin } : {}),
        ...(s.circularPorts ? { circularPorts: true } : {}),
        ...(s.interactiveState ? { interactiveState: s.interactiveState } : {}),
        svg: s.svg,
      })),
    },
    null,
    2,
  );
}

// Built-in catalog compiled once from symbol-catalog.json.
const BUILTIN_DEFS: readonly SchematicSymbolDefinition[] = parseSymbolCatalogJson(symbolCatalogJson);
export const BUILTIN_SCHEMATIC_SYMBOLS: readonly CompiledSchematicSymbol[] = BUILTIN_DEFS.flatMap((def) => {
  const compiled = compileSymbolDefinition(def, { builtIn: true });
  return compiled ? [compiled] : [];
});
const BUILTIN_BY_ID = new Map<string, CompiledSchematicSymbol>(
  BUILTIN_SCHEMATIC_SYMBOLS.map((s) => [s.id, s]),
);

export const getBuiltInSymbolById = (id: string): CompiledSchematicSymbol | undefined =>
  BUILTIN_BY_ID.get(id);

// Reactive client-side custom symbol store (overrides + user-added symbols).
let customDefs = new Map<string, SchematicSymbolDefinition>();
let hydrated = false;
let mergedCache: readonly CompiledSchematicSymbol[] | null = null;
let mergedByIdCache: Map<string, CompiledSchematicSymbol> | null = null;
const inlineCompileCache = new Map<string, CompiledSchematicSymbol>();
const listeners = new Set<() => void>();

function ensureHydrated() {
  if (hydrated || typeof window === "undefined") return;
  hydrated = true;
  try {
    const raw = window.localStorage.getItem(CUSTOM_SYMBOLS_STORAGE_KEY);
    if (!raw) return;
    const defs = parseSymbolCatalogJson(JSON.parse(raw));
    customDefs = new Map(defs.map((d) => [d.id, d]));
    mergedCache = null;
    mergedByIdCache = null;
  } catch {
    // Ignore corrupted storage.
  }
}

function persistCustomDefs() {
  if (typeof window === "undefined") return;
  try {
    if (customDefs.size === 0) window.localStorage.removeItem(CUSTOM_SYMBOLS_STORAGE_KEY);
    else window.localStorage.setItem(CUSTOM_SYMBOLS_STORAGE_KEY, exportSymbolsToJson([...customDefs.values()]));
  } catch {
    // Ignore storage quota errors.
  }
}

function rebuildMerged() {
  ensureHydrated();
  if (mergedCache && mergedByIdCache) return;
  const list: CompiledSchematicSymbol[] = [];
  const byId = new Map<string, CompiledSchematicSymbol>();

  for (const builtIn of BUILTIN_SCHEMATIC_SYMBOLS) {
    const override = customDefs.get(builtIn.id);
    const entry = override
      ? (compileSymbolDefinition(override, { builtIn: true, overridden: true }) ?? builtIn)
      : builtIn;
    list.push(entry);
    byId.set(entry.id, entry);
  }
  for (const def of customDefs.values()) {
    if (BUILTIN_BY_ID.has(def.id)) continue;
    const compiled = compileSymbolDefinition(def, { builtIn: false });
    if (compiled) {
      list.push(compiled);
      byId.set(compiled.id, compiled);
    }
  }
  mergedCache = list;
  mergedByIdCache = byId;
}

function notifySymbolChange() {
  mergedCache = null;
  mergedByIdCache = null;
  for (const listener of listeners) listener();
}

export function getAllSymbols(): readonly CompiledSchematicSymbol[] {
  rebuildMerged();
  return mergedCache!;
}

export function getSymbolById(id: string): CompiledSchematicSymbol | undefined {
  rebuildMerged();
  return mergedByIdCache!.get(id);
}

export function getInlineCompiledSymbol(def: SchematicSymbolDefinition): CompiledSchematicSymbol | undefined {
  const key = `${def.id}|${def.alignment ?? "axis"}|${def.flowOrigin ? `${def.flowOrigin.x},${def.flowOrigin.y}` : ""}|${def.circularPorts ? 1 : 0}|${def.interactiveState ?? ""}|${def.svg}`;
  let cached = inlineCompileCache.get(key);
  if (!cached) {
    const compiled = compileSymbolDefinition(def, { builtIn: BUILTIN_BY_ID.has(def.id) });
    if (!compiled) return undefined;
    inlineCompileCache.set(key, compiled);
    cached = compiled;
  }
  return cached;
}

export function subscribeSymbols(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function upsertCustomSymbols(defs: readonly SchematicSymbolDefinition[]): CompiledSchematicSymbol[] {
  ensureHydrated();
  const added: CompiledSchematicSymbol[] = [];
  for (const raw of defs) {
    const def = parseSymbolDefinition(raw);
    if (!def) continue;
    const builtIn = BUILTIN_BY_ID.has(def.id);
    const compiled = compileSymbolDefinition(def, { builtIn, overridden: builtIn });
    if (!compiled) continue;
    customDefs.set(def.id, def);
    added.push(compiled);
  }
  if (added.length > 0) {
    persistCustomDefs();
    notifySymbolChange();
  }
  return added;
}

export function removeCustomSymbol(id: string): boolean {
  ensureHydrated();
  if (!customDefs.delete(id)) return false;
  persistCustomDefs();
  notifySymbolChange();
  return true;
}

export function resetCustomSymbols(): void {
  ensureHydrated();
  if (customDefs.size === 0) return;
  customDefs.clear();
  persistCustomDefs();
  notifySymbolChange();
}
