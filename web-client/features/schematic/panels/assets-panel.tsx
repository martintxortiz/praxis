"use client";

import { ContextMenu } from "@base-ui/react/context-menu";
import { Add, ChevronRight, CollapseAll, Download, Edit, Folder, Reset, TrashCan, Upload } from "@carbon/icons-react";
import { useRef, useState, useSyncExternalStore } from "react";
import { IconButton } from "@/components/ui/icon-button";
import { MenuItem, MenuPopup, MenuSeparator } from "@/components/ui/menu";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SearchHeader } from "@/components/ui/search-header";
import { TREE_ROW, TreeBranch, treeIndent } from "@/components/ui/tree-row";
import { cn } from "@/lib/cn";
import { downloadText } from "@/lib/files";
import { parseJson, toggled } from "@/lib/values";
import { assetDrag, findAssets, type Asset } from "../assets";
import { symbolLibrary } from "../symbols/library";
import { createSymbol, readSymbolFile, saveSymbolFile, type SchematicSymbol } from "../symbols/symbol";
import { AssetPreview } from "./asset-preview";
import { SymbolDialog } from "./symbol-dialog";

const INDENT = treeIndent(0);

/** Lists everything that can be dragged onto the schematic. SVG and JSON files can be dropped here to add symbols. */
export function AssetsPanel() {
  const symbols = useSyncExternalStore(symbolLibrary.subscribe, symbolLibrary.list, symbolLibrary.listBuiltIn);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [closedFolders, setClosedFolders] = useState<ReadonlySet<string>>(new Set());
  const [message, setMessage] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ readonly isOpen: boolean; readonly symbol?: SchematicSymbol }>({ isOpen: false });

  const isSearching = query.trim() !== "";
  const folders = findAssets(symbols, query);
  const folderNames = [...findAssets(symbols).keys()];
  const hasOpenFolder = folderNames.some((name) => !closedFolders.has(name));

  const importFiles = async (files: FileList) => {
    const count = await importSymbols([...files]);
    setMessage(count > 0 ? `Imported ${count} symbol${count === 1 ? "" : "s"}` : "No valid SVG or JSON symbols found");
  };

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      }}
      onDrop={(e) => {
        if (e.dataTransfer.files.length === 0) return;
        e.preventDefault();
        void importFiles(e.dataTransfer.files);
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".svg,.json,image/svg+xml,application/json"
        multiple
        hidden
        onChange={async (e) => {
          const input = e.currentTarget;
          if (input.files) await importFiles(input.files);
          input.value = ""; // So that the same file can be chosen again.
        }}
      />

      <SearchHeader
        label="Search assets"
        query={query}
        onQueryChange={(next) => {
          setQuery(next);
          setMessage(null);
        }}
      >
        <IconButton icon={Add} label="Add new symbol" onClick={() => setDialog({ isOpen: true })} />
        <IconButton icon={Upload} label="Import SVG or JSON symbols" onClick={() => fileInputRef.current?.click()} />
        <IconButton icon={Download} label="Export symbols JSON" onClick={() => exportSymbols("praxis-symbols", symbols)} />
        <IconButton
          icon={CollapseAll}
          label={hasOpenFolder ? "Collapse all" : "Expand all"}
          onClick={() => {
            setQuery("");
            setClosedFolders(new Set(hasOpenFolder ? folderNames : []));
          }}
        />
      </SearchHeader>

      {message && (
        <div role="status" className="flex items-center justify-between border-b border-line px-2.5 py-1 text-[11px] text-neutral-400">
          <span className="truncate">{message}</span>
          <button type="button" onClick={() => setMessage(null)} className="ml-2 cursor-pointer text-neutral-500 hover:text-neutral-200">
            Dismiss
          </button>
        </div>
      )}

      {folders.size === 0 ? (
        <div role="status" className="px-2.5 py-2 text-[13px] text-neutral-400">
          No matches
        </div>
      ) : (
        <ScrollArea contentClassName="px-1 pb-1">
          <div className="flex flex-col gap-px">
            {[...folders].map(([name, assets]) => {
              const isOpen = isSearching || !closedFolders.has(name);
              return (
                <div key={name} className="flex flex-col gap-px">
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => !isSearching && setClosedFolders(toggled(closedFolders, name))}
                    style={{ paddingLeft: INDENT }}
                    className={cn(TREE_ROW, "text-neutral-400 hover:bg-surface-hover hover:text-neutral-200")}
                  >
                    <span className="flex shrink-0 items-center gap-0.5">
                      <ChevronRight size={16} className={cn("shrink-0 text-neutral-500", isOpen && "rotate-90")} />
                      <Folder size={16} className="shrink-0 text-neutral-400" />
                    </span>
                    <span className="truncate">{name}</span>
                  </button>
                  {isOpen && (
                    <TreeBranch indent={INDENT}>
                      <div role="list" style={{ paddingLeft: treeIndent(1) }} className="flex flex-wrap gap-0.5 py-0.5 pr-1">
                        {assets.map((asset) => (
                          <AssetTile key={asset.symbol?.id ?? asset.kind} asset={asset} onEdit={(symbol) => setDialog({ isOpen: true, symbol })} />
                        ))}
                      </div>
                    </TreeBranch>
                  )}
                </div>
              );
            })}
          </div>
        </ScrollArea>
      )}

      <SymbolDialog symbol={dialog.symbol} isOpen={dialog.isOpen} onOpenChange={(isOpen) => setDialog({ ...dialog, isOpen })} />
    </div>
  );
}

function AssetTile({ asset, onEdit }: { asset: Asset; onEdit: (symbol: SchematicSymbol) => void }) {
  const { kind, name, symbol } = asset;
  const tile = (
    <div
      role="listitem"
      title={name}
      draggable
      onDragStart={(e) => {
        assetDrag.write(e.dataTransfer, { kind, symbolId: symbol?.id });
        e.dataTransfer.effectAllowed = "copy";
      }}
      className="flex w-16 cursor-grab flex-col items-center gap-1 rounded-[2px] px-1 py-1 text-neutral-400 select-none hover:bg-surface-hover hover:text-neutral-200 active:cursor-grabbing"
    >
      <span className="w-full truncate text-center text-[11px] leading-tight">{name}</span>
      <span className="flex h-7 items-center justify-center">
        <AssetPreview asset={asset} />
      </span>
    </div>
  );
  if (!symbol) return tile;

  const isBuiltIn = symbolLibrary.isBuiltIn(symbol.id);
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger>{tile}</ContextMenu.Trigger>
      <MenuPopup>
        <MenuItem icon={Edit} label="Edit symbol" onClick={() => onEdit(symbol)} />
        <MenuItem icon={Download} label="Export SVG" onClick={() => downloadText(`${symbol.id}.svg`, symbol.svg, "image/svg+xml")} />
        <MenuItem icon={Download} label="Export JSON" onClick={() => exportSymbols(symbol.id, [symbol])} />
        {symbolLibrary.isCustom(symbol.id) && (
          <>
            <MenuSeparator />
            <MenuItem
              icon={isBuiltIn ? Reset : TrashCan}
              label={isBuiltIn ? "Reset to default" : "Delete symbol"}
              onClick={() => symbolLibrary.remove(symbol.id)}
            />
          </>
        )}
      </MenuPopup>
    </ContextMenu.Root>
  );
}

const exportSymbols = (filename: string, symbols: readonly SchematicSymbol[]) =>
  downloadText(`${filename}.json`, saveSymbolFile(symbols), "application/json");

/** Adds the symbols found in SVG and JSON files to the library. Returns how many there were. */
async function importSymbols(files: readonly File[]): Promise<number> {
  const takenIds = new Set(symbolLibrary.list().map((symbol) => symbol.id));
  const imported: SchematicSymbol[] = [];
  for (const file of files) {
    const text = await file.text().catch(() => "");
    const json = parseJson(text);
    const symbol = json === undefined ? createSymbol({ svg: text, name: nameFromFile(file.name) }, takenIds) : null;
    if (symbol) takenIds.add(symbol.id);
    imported.push(...(symbol ? [symbol] : readSymbolFile(json)));
  }
  if (imported.length > 0) symbolLibrary.save(imported);
  return new Set(imported.map((symbol) => symbol.id)).size;
}

/** "relief-valve.svg" becomes "Relief Valve". */
const nameFromFile = (filename: string) =>
  filename
    .replace(/\.svg$/i, "")
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
