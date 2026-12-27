"use client";

import { ContextMenu } from "@base-ui/react/context-menu";
import { Add, ChevronRight, CollapseAll, Download, Edit, Folder, Reset, TrashCan, Upload } from "@carbon/icons-react";
import { useRef, useState, useSyncExternalStore } from "react";
import { IconButton } from "@/components/ui/icon-button";
import { MenuItem, MenuPopup, MenuSeparator } from "@/components/ui/menu";
import { OverflowText } from "@/components/ui/overflow-text";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SearchHeader } from "@/components/ui/search-header";
import { showToast, type ToastOptions } from "@/components/ui/toast";
import { FOCUS_RING } from "@/components/ui/styles";
import { TREE_ROW, TreeBranch, treeIndent } from "@/components/ui/tree-row";
import { cn } from "@/lib/cn";
import { downloadText } from "@/lib/files";
import { parseJson, toggled } from "@/lib/values";
import { assetDrag, findAssets, type Asset } from "../assets";
import type { EditorView } from "../editor-view";
import { symbolLibrary } from "../symbols/library";
import { createSymbol, readSymbolFile, saveSymbolFile, type SchematicSymbol } from "../symbols/symbol";
import { AssetPreview } from "./asset-preview";
import { SymbolDialog, removeSymbol, saveSymbols } from "./symbol-dialog";

const INDENT = treeIndent(0);

/** Lists everything that can be put on the workspace, by dragging or clicking. SVG and JSON files can be dropped here to add symbols to schematics. */
export function AssetsPanel({ view }: { view: EditorView }) {
  const { type } = view.editor;
  const hasSymbols = type === "schematic";
  const symbols = useSyncExternalStore(symbolLibrary.subscribe, symbolLibrary.list, symbolLibrary.listBuiltIn);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [closedFolders, setClosedFolders] = useState<ReadonlySet<string>>(new Set());
  const [dialog, setDialog] = useState<{ readonly isOpen: boolean; readonly symbol?: SchematicSymbol }>({ isOpen: false });

  const isSearching = query.trim() !== "";
  const folders = findAssets(type, symbols, query);
  const folderNames = [...findAssets(type, symbols).keys()];
  const hasOpenFolder = folderNames.some((name) => !closedFolders.has(name));

  const importFiles = async (files: FileList) => showToast(importToast(await importSymbols([...files])));

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      onDragOver={(e) => {
        if (!hasSymbols || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      }}
      onDrop={(e) => {
        if (!hasSymbols || e.dataTransfer.files.length === 0) return;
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

      <SearchHeader label="Search assets" query={query} onQueryChange={setQuery}>
        <IconButton
          icon={CollapseAll}
          label={hasOpenFolder ? "Collapse all" : "Expand all"}
          onClick={() => {
            setQuery("");
            setClosedFolders(new Set(hasOpenFolder ? folderNames : []));
          }}
        />
        {hasSymbols && (
          <>
            <IconButton icon={Upload} label="Import symbols" onClick={() => fileInputRef.current?.click()} />
            <IconButton icon={Download} label="Export symbols" onClick={() => exportSymbols("praxis-symbols", symbols)} />
            <IconButton icon={Add} label="New symbol" onClick={() => setDialog({ isOpen: true })} />
          </>
        )}
      </SearchHeader>

      {folders.size === 0 ? (
        <div role="status" className="px-2.5 py-2 text-[13px] text-neutral-400">
          No matches
        </div>
      ) : (
        <ScrollArea className="px-1 pt-px pb-1 scroll-py-px">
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
                    <OverflowText>{name}</OverflowText>
                  </button>
                  {isOpen && (
                    <TreeBranch indent={INDENT}>
                      <div role="group" aria-label={name} style={{ paddingLeft: treeIndent(1) }} className="flex flex-wrap gap-0.5 py-0.5 pr-1">
                        {assets.map((asset) => (
                          <AssetTile
                            key={asset.symbol?.id ?? asset.kind}
                            asset={asset}
                            onAdd={() => view.addAsset({ kind: asset.kind, symbolId: asset.symbol?.id })}
                            onEdit={(symbol) => setDialog({ isOpen: true, symbol })}
                          />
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

/** One asset. Symbols also have a context menu to edit, export and remove them. */
function AssetTile({ asset, onAdd, onEdit }: { asset: Asset; onAdd: () => void; onEdit: (symbol: SchematicSymbol) => void }) {
  const { kind, name, symbol } = asset;
  const tile = (
    <button
      type="button"
      draggable
      onClick={onAdd}
      onDragStart={(e) => {
        assetDrag.write(e.dataTransfer, { kind, symbolId: symbol?.id });
        e.dataTransfer.effectAllowed = "copy";
      }}
      className={cn(
        "flex w-16 cursor-grab flex-col items-center gap-1 rounded-[2px] px-1 py-1 text-neutral-400 select-none hover:bg-surface-hover hover:text-neutral-200 active:cursor-grabbing",
        FOCUS_RING,
      )}
    >
      <OverflowText className="w-full text-center text-[11px] leading-tight">{name}</OverflowText>
      <span className="flex h-7 items-center justify-center">
        <AssetPreview asset={asset} />
      </span>
    </button>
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
              onClick={() => removeSymbol(symbol.id)}
            />
          </>
        )}
      </MenuPopup>
    </ContextMenu.Root>
  );
}

const exportSymbols = (filename: string, symbols: readonly SchematicSymbol[]) =>
  downloadText(`${filename}.json`, saveSymbolFile(symbols), "application/json");

interface ImportResult {
  readonly count: number;
  /** Names of the files without any symbols. */
  readonly unreadable: readonly string[];
}

export function importToast({ count, unreadable }: ImportResult): ToastOptions {
  if (count === 0) return { type: "error", text: "No valid SVG or JSON symbols found." };
  const text = `Imported ${count} symbol${count === 1 ? "" : "s"}.`;
  if (unreadable.length === 0) return { type: "success", text };
  return { type: "warning", text: `${text} ${unreadable.length === 1 ? unreadable[0] : `${unreadable.length} files`} had no valid symbols.` };
}

/** Adds the symbols found in SVG and JSON files to the library. */
async function importSymbols(files: readonly File[]): Promise<ImportResult> {
  const takenIds = new Set(symbolLibrary.list().map((symbol) => symbol.id));
  const imported: SchematicSymbol[] = [];
  const unreadable: string[] = [];
  for (const file of files) {
    const text = await file.text().catch(() => "");
    const json = parseJson(text);
    const symbol = json === undefined ? createSymbol({ svg: text, name: nameFromFile(file.name) }, takenIds) : null;
    const found = symbol ? [symbol] : readSymbolFile(json);
    for (const { id } of found) takenIds.add(id);
    if (found.length === 0) unreadable.push(file.name);
    imported.push(...found);
  }
  if (imported.length > 0) saveSymbols(imported);
  return { count: new Set(imported.map((symbol) => symbol.id)).size, unreadable };
}

/** "relief-valve.svg" becomes "Relief Valve". */
const nameFromFile = (filename: string) =>
  filename
    .replace(/\.svg$/i, "")
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
