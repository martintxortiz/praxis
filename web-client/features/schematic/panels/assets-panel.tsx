import { ContextMenu } from "@kobalte/core/context-menu";
import { createMemo, createSignal, For, Show, untrack } from "solid-js";
import { createDialog } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { IconButton } from "@/components/ui/icon-button";
import {
  AddIcon,
  ChevronRightIcon,
  CollapseAllIcon,
  DownloadIcon,
  EditIcon,
  FolderIcon,
  ResetIcon,
  TrashCanIcon,
  UploadIcon,
} from "@/components/ui/icons";
import { MenuItem, MenuPopup, MenuSeparator } from "@/components/ui/menu";
import { OverflowText } from "@/components/ui/overflow-text";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SearchHeader } from "@/components/ui/search-header";
import { FOCUS_RING } from "@/components/ui/styles";
import { showToast, type ToastOptions } from "@/components/ui/toast";
import { TREE_ROW, TreeBranch, treeIndent } from "@/components/ui/tree-row";
import { cn } from "@/lib/cn";
import { downloadText } from "@/lib/files";
import { follow } from "@/lib/follow";
import { parseJson, toggled } from "@/lib/values";
import { assetDrag, findAssets, type Asset } from "../assets";
import type { EditorView } from "../editor-view";
import { symbolLibrary } from "../symbols/library";
import { createSymbol, readSymbolFile, saveSymbolFile, type SchematicSymbol } from "../symbols/symbol";
import { AssetPreview } from "./asset-preview";
import { SymbolDialog, removeSymbol, saveSymbols } from "./symbol-dialog";

const INDENT = treeIndent(0);

/** Lists everything that can be put on the workspace, by dragging or clicking. SVG and JSON files can be dropped here to add symbols to schematics. */
export function AssetsPanel(props: { view: EditorView }) {
  const view = untrack(() => props.view);
  const { type } = view.editor;
  const hasSymbols = type === "schematic";
  const symbols = follow(symbolLibrary.subscribe, symbolLibrary.list);
  let fileInput: HTMLInputElement | undefined;
  const [query, setQuery] = createSignal("");
  const [closedFolders, setClosedFolders] = createSignal<ReadonlySet<string>>(new Set());
  const [dialog, openDialog] = createDialog<SchematicSymbol | undefined>();

  const isSearching = () => query().trim() !== "";
  const folders = createMemo(() => [...findAssets(type, symbols(), query())]);
  const folderNames = createMemo(() => [...findAssets(type, symbols()).keys()]);
  const hasOpenFolder = () => folderNames().some((name) => !closedFolders().has(name));

  const importFiles = async (files: FileList) => showToast(importToast(await importSymbols([...files])));

  return (
    <div
      class="flex min-h-0 flex-1 flex-col"
      onDragOver={(e) => {
        if (!hasSymbols || !e.dataTransfer?.types.includes("Files")) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      }}
      onDrop={(e) => {
        if (!hasSymbols || !e.dataTransfer?.files.length) return;
        e.preventDefault();
        void importFiles(e.dataTransfer.files);
      }}
    >
      <input
        ref={(element) => (fileInput = element)}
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

      <SearchHeader label="Search assets" query={query()} onQueryChange={setQuery}>
        <IconButton
          icon={CollapseAllIcon}
          label={hasOpenFolder() ? "Collapse all" : "Expand all"}
          onClick={() => {
            setQuery("");
            setClosedFolders(new Set(hasOpenFolder() ? folderNames() : []));
          }}
        />
        <Show when={hasSymbols}>
          <IconButton icon={UploadIcon} label="Import symbols" onClick={() => fileInput?.click()} />
          <IconButton icon={DownloadIcon} label="Export symbols" onClick={() => exportSymbols("praxis-symbols", symbols())} />
          <IconButton icon={AddIcon} label="New symbol" onClick={() => openDialog(undefined)} />
        </Show>
      </SearchHeader>

      <Show
        when={folders().length > 0}
        fallback={
          <div role="status" class="px-2.5 py-2 text-[13px] text-neutral-400">
            No matches
          </div>
        }
      >
        <ScrollArea class="px-1 pt-px pb-1 scroll-py-px">
          <div class="flex flex-col gap-px">
            <For each={folders()} keyed={([name]) => name}>
              {(folder) => {
                const name = () => folder()[0];
                const isOpen = () => isSearching() || !closedFolders().has(name());
                return (
                  <div class="flex flex-col gap-px">
                    <button
                      type="button"
                      aria-expanded={isOpen() ? "true" : "false"}
                      onClick={() => !isSearching() && setClosedFolders(toggled(closedFolders(), name()))}
                      style={{ "padding-left": `${INDENT}px` }}
                      class={cn(TREE_ROW, "text-neutral-400 hover:bg-surface-hover hover:text-neutral-200")}
                    >
                      <span class="flex shrink-0 items-center gap-0.5">
                        <Icon icon={ChevronRightIcon} class={cn("text-neutral-500", isOpen() && "rotate-90")} />
                        <Icon icon={FolderIcon} class="text-neutral-400" />
                      </span>
                      <OverflowText>{name()}</OverflowText>
                    </button>
                    <Show when={isOpen()}>
                      <TreeBranch indent={INDENT}>
                        <div
                          role="group"
                          aria-label={name()}
                          style={{ "padding-left": `${treeIndent(1)}px` }}
                          class="flex flex-wrap gap-0.5 py-0.5 pr-1"
                        >
                          {/* The key changes with the drawing, because a tile shows one that never changes. */}
                          <For each={folder()[1]} keyed={({ kind, symbol }) => symbol ?? kind}>
                            {(asset) => (
                              <AssetTile
                                asset={asset()}
                                onAdd={() => view.addAsset({ kind: asset().kind, symbolId: asset().symbol?.id })}
                                onEdit={openDialog}
                              />
                            )}
                          </For>
                        </div>
                      </TreeBranch>
                    </Show>
                  </div>
                );
              }}
            </For>
          </div>
        </ScrollArea>
      </Show>

      <Show when={dialog()} keyed>
        {({ content, isOpen, close }) => <SymbolDialog symbol={content} isOpen={isOpen()} onClose={close} />}
      </Show>
    </div>
  );
}

/** One asset. Symbols also have a context menu to edit, export and remove them. */
function AssetTile(props: { asset: Asset; onAdd: () => void; onEdit: (symbol: SchematicSymbol) => void }) {
  const { kind, name, symbol } = untrack(() => props.asset);
  const tile = () => (
    <button
      type="button"
      draggable="true"
      onClick={() => props.onAdd()}
      onDragStart={(e) => {
        if (!e.dataTransfer) return;
        assetDrag.write(e.dataTransfer, { kind, symbolId: symbol?.id });
        e.dataTransfer.effectAllowed = "copy";
      }}
      class={cn(
        "flex w-16 cursor-grab flex-col items-center gap-1 rounded-[2px] px-1 py-1 text-neutral-400 select-none hover:bg-surface-hover hover:text-neutral-200 active:cursor-grabbing",
        FOCUS_RING,
      )}
    >
      <OverflowText class="w-full text-center text-[11px] leading-tight">{name}</OverflowText>
      <span class="flex h-7 items-center justify-center">
        <AssetPreview asset={props.asset} />
      </span>
    </button>
  );
  return (
    <Show when={symbol} keyed fallback={tile()}>
      {(symbol) => (
        <ContextMenu>
          <ContextMenu.Trigger>{tile()}</ContextMenu.Trigger>
          <SymbolMenu symbol={symbol} onEdit={() => props.onEdit(symbol)} />
        </ContextMenu>
      )}
    </Show>
  );
}

const SymbolMenu = (props: { symbol: SchematicSymbol; onEdit: () => void }) => (
  <MenuPopup>
    <MenuItem icon={EditIcon} label="Edit symbol" onSelect={props.onEdit} />
    <MenuItem icon={DownloadIcon} label="Export SVG" onSelect={() => downloadText(`${props.symbol.id}.svg`, props.symbol.svg, "image/svg+xml")} />
    <MenuItem icon={DownloadIcon} label="Export JSON" onSelect={() => exportSymbols(props.symbol.id, [props.symbol])} />
    <Show when={symbolLibrary.isCustom(props.symbol.id)}>
      <MenuSeparator />
      <Show
        when={symbolLibrary.isBuiltIn(props.symbol.id)}
        fallback={<MenuItem icon={TrashCanIcon} label="Delete symbol" onSelect={() => removeSymbol(props.symbol.id)} />}
      >
        <MenuItem icon={ResetIcon} label="Reset to default" onSelect={() => removeSymbol(props.symbol.id)} />
      </Show>
    </Show>
  </MenuPopup>
);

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
