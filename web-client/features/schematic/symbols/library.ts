import { readStored, subscribeStored, writeStored } from "../../../lib/storage.ts";
import catalog from "./catalog.json" with { type: "json" };
import { readSymbolFile, saveSymbol, type SchematicSymbol } from "./symbol.ts";

/** The symbols offered in the assets panel: the built-in catalog plus the user's own, which are kept in this browser. */

const STORAGE_KEY = "praxis:schematic-symbols";
const byId = (symbols: readonly SchematicSymbol[]) => new Map(symbols.map((symbol) => [symbol.id, symbol]));

const builtIn: ReadonlyMap<string, SchematicSymbol> = byId(readSymbolFile(catalog));
const builtInList: readonly SchematicSymbol[] = [...builtIn.values()];
const listeners = new Set<() => void>();
const readCustom = (): ReadonlyMap<string, SchematicSymbol> => byId(readSymbolFile(readStored(STORAGE_KEY)));
let custom = readCustom();
/** Custom symbols replace built-in ones with the same id, in place. */
let all: ReadonlyMap<string, SchematicSymbol> = new Map([...builtIn, ...custom]);
let list: readonly SchematicSymbol[] = [...all.values()];

function showCustom(next: ReadonlyMap<string, SchematicSymbol>) {
  custom = next;
  all = new Map([...builtIn, ...custom]);
  list = [...all.values()];
  for (const listener of listeners) listener();
}

/** Returns whether the browser stored the change. If not, it is gone after a reload. */
function setCustom(next: ReadonlyMap<string, SchematicSymbol>): boolean {
  showCustom(next);
  return writeStored(STORAGE_KEY, next.size > 0 ? { version: 1, symbols: Array.from(next.values(), saveSymbol) } : null);
}

// Follows other tabs. Otherwise the next change in this one would delete the symbols that were added there.
if (typeof window !== "undefined") subscribeStored(STORAGE_KEY, () => showCustom(readCustom()));

export const symbolLibrary = {
  /** `list` returns the same array until something changes, so what shows it only updates then. */
  list: () => list,
  listBuiltIn: () => builtInList,
  get: (id: string) => all.get(id),
  isBuiltIn: (id: string) => builtIn.has(id),
  isCustom: (id: string) => custom.has(id),
  save: (symbols: readonly SchematicSymbol[]) => setCustom(new Map([...custom, ...byId(symbols)])),
  /** Deletes a custom symbol, or restores the built-in one it replaced. */
  remove: (id: string) => setCustom(new Map([...custom].filter(([customId]) => customId !== id))),
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};
