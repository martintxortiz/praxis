"use client";

import { ContextMenu } from "@base-ui/react/context-menu";
import {
  Add,
  ChevronRight,
  CollapseAll,
  ContainerImage,
  Download,
  Edit,
  Folder,
  OverflowMenuHorizontal,
  Reset,
  TrashCan,
  Upload,
} from "@carbon/icons-react";
import { usePathname } from "next/navigation";
import { Suspense, use, useRef, useState, useSyncExternalStore, type DragEvent } from "react";
import { ContextMenuItem, ContextMenuSeparator } from "@/components/ui/context-menu-item";
import { IconButton } from "@/components/ui/icon-button";
import { PanelResizeHandle, useResizablePanel } from "@/components/ui/resize-handle";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  PanelSearchHeader,
  TREE_ROW_CLASS,
  TreeBranch,
  treeRowPadding,
} from "@/components/ui/tree-row";
import { cn } from "@/lib/cn";
import { findLeafNode, parseDashboardRoute } from "@/lib/nodes";
import { ASSETS_PANEL_WIDTH_KEY, ASSETS_PANEL_WIDTH_SPEC } from "@/lib/preferences";
import {
  BUILTIN_SCHEMATIC_SYMBOLS,
  SCHEMATIC_STYLE,
  STRUCTURAL_ASSETS,
  createSymbolFromSvg,
  exportSymbolsToJson,
  filterAssetFolders,
  getAllSymbols,
  parseSymbolCatalogJson,
  removeCustomSymbol,
  stripCompiledSymbol,
  subscribeSymbols,
  upsertCustomSymbols,
  writeDraggedAsset,
  type CompiledSchematicSymbol,
  type SchematicAssetSpec,
  type SchematicAssetType,
} from "@/lib/schematic";
import { POPUP_CLASS } from "@/lib/ui";
import { useDashboard } from "./dashboard-provider";
import { SchematicPropertiesPanel } from "./schematic-properties-panel";
import { SymbolEditorDialog, SymbolSvgPreview } from "./symbol-editor-dialog";

function useActiveSchematic() {
  const { workspacesPromise } = useDashboard();
  const route = parseDashboardRoute(usePathname());
  if (route?.tab !== "explorer") return null;
  const workspace = findLeafNode(use(workspacesPromise), route.id);
  return workspace?.type === "SCHEMATIC" ? workspace : null;
}

function downloadTextFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function titleFromFilename(filename: string): string {
  return filename
    .replace(/\.svg$/i, "")
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

function AssetPreview({
  id,
  symbol,
}: {
  id: SchematicAssetType;
  symbol?: CompiledSchematicSymbol;
}) {
  if (id === "box") {
    return (
      <svg viewBox="0 0 22 28" aria-hidden="true" className="h-7 w-5.5 shrink-0">
        <rect
          x="1.5"
          y="1.5"
          width="19"
          height="25"
          rx="1.5"
          fill="none"
          stroke={SCHEMATIC_STYLE.boxStroke}
          strokeWidth="1.5"
        />
      </svg>
    );
  }
  if (symbol) {
    return <SymbolSvgPreview symbol={symbol} />;
  }
  if (id === "sequence") {
    return (
      <svg viewBox="0 0 44 22" aria-hidden="true" className="h-5.5 w-11 shrink-0">
        <rect x="0" y="2" width="44" height="18" rx="2" fill={SCHEMATIC_STYLE.background} />
        <rect x="3" y="5" width="11" height="12" rx="2" fill={SCHEMATIC_STYLE.sequencePauseBg} />
        <rect x="6.5" y="8" width="1.5" height="6" rx="0.5" fill="#ffffff" />
        <rect x="9" y="8" width="1.5" height="6" rx="0.5" fill="#ffffff" />
        <rect x="16.5" y="5" width="11" height="12" rx="2" fill={SCHEMATIC_STYLE.sequenceRunBg} />
        <polygon points="20,8 24.5,11 20,14" fill="#ffffff" />
        <rect x="30" y="5" width="11" height="12" rx="2" fill={SCHEMATIC_STYLE.sequenceStopBg} />
        <rect x="33" y="8.5" width="5" height="5" rx="0.5" fill="#ffffff" />
      </svg>
    );
  }
  if (id === "toggle") {
    return (
      <svg viewBox="0 0 44 22" aria-hidden="true" className="h-5.5 w-11 shrink-0">
        <rect x="0" y="3" width="44" height="16" rx="2" fill={SCHEMATIC_STYLE.background} />
        <rect x="22" y="3" width="22" height="16" rx="2" fill={SCHEMATIC_STYLE.toggleActive} />
        <text
          x="11"
          y="13.5"
          textAnchor="middle"
          fill={SCHEMATIC_STYLE.unitFill}
          fontFamily={SCHEMATIC_STYLE.fontFamily}
          fontSize="7"
        >
          ON
        </text>
        <text
          x="33"
          y="13.5"
          textAnchor="middle"
          fill={SCHEMATIC_STYLE.textFill}
          fontFamily={SCHEMATIC_STYLE.fontFamily}
          fontSize="7"
        >
          OFF
        </text>
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 44 22" aria-hidden="true" className="h-5.5 w-11 shrink-0">
      <rect x="0" y="0" width="44" height="22" rx="2" fill={SCHEMATIC_STYLE.background} />
      <text
        x="22"
        y="14.5"
        textAnchor="middle"
        fill={SCHEMATIC_STYLE.textFill}
        fontFamily={SCHEMATIC_STYLE.fontFamily}
        fontSize="10"
      >
        {id === "label" ? "ABC" : "00.0"}
      </text>
    </svg>
  );
}

const getBuiltInSnapshot = () => BUILTIN_SCHEMATIC_SYMBOLS;

function SchematicEditPanel() {
  const workspace = useActiveSchematic();
  const { editingWorkspaceId, propertiesOpen, schematicInspector, showAssetsPanel } = useDashboard();
  const asideRef = useRef<HTMLElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { width, setDragWidth, saveWidth } = useResizablePanel(
    ASSETS_PANEL_WIDTH_KEY,
    ASSETS_PANEL_WIDTH_SPEC,
  );
  const [query, setQuery] = useState("");
  const [collapsedFolders, setCollapsedFolders] = useState<ReadonlySet<string>>(() => new Set());
  const [editorState, setEditorState] = useState<{ open: boolean; symbol: CompiledSchematicSymbol | null }>({
    open: false,
    symbol: null,
  });
  const [importStatus, setImportStatus] = useState<string | null>(null);

  const symbols = useSyncExternalStore(subscribeSymbols, getAllSymbols, getBuiltInSnapshot);

  if (!workspace || editingWorkspaceId !== workspace.id) return null;

  const symbolById = new Map(symbols.map((s) => [s.id, s]));
  const allAssets: SchematicAssetSpec[] = [
    ...STRUCTURAL_ASSETS,
    ...symbols.map((s) => ({
      id: s.id,
      name: s.name,
      folder: s.folder,
      defaultWidth: s.baseWidth,
      defaultHeight: s.baseHeight,
    })),
  ];

  const activeInspector =
    schematicInspector &&
    schematicInspector.workspaceId === workspace.id &&
    (schematicInspector.selectedWidgets.length > 0 || schematicInspector.selectedConnections.length > 0)
      ? schematicInspector
      : null;

  const isSearching = query.trim().length > 0;
  const allFolders = filterAssetFolders("", allAssets);
  const visibleFolders = isSearching ? filterAssetFolders(query, allAssets) : allFolders;
  const hasExpanded = allFolders.some((f) => !collapsedFolders.has(f.name));

  const importFiles = async (files: FileList | File[]) => {
    const list = Array.from(files);
    if (list.length === 0) return;
    const existingIds = new Set(getAllSymbols().map((s) => s.id));
    const toUpsert = [];
    for (const file of list) {
      try {
        const text = await file.text();
        if (file.name.toLowerCase().endsWith(".json") || text.trim().startsWith("{") || text.trim().startsWith("[")) {
          toUpsert.push(...parseSymbolCatalogJson(JSON.parse(text)));
        } else {
          const def = createSymbolFromSvg(text, {
            name: titleFromFilename(file.name) || undefined,
            existingIds,
          });
          if (def) {
            existingIds.add(def.id);
            toUpsert.push(def);
          }
        }
      } catch {
        // Skip invalid files.
      }
    }
    const added = upsertCustomSymbols(toUpsert);
    setImportStatus(
      added.length > 0
        ? `Imported ${added.length} symbol${added.length === 1 ? "" : "s"}`
        : "No valid SVG or JSON symbols found",
    );
  };

  const handleFileDrop = (e: DragEvent<HTMLElement>) => {
    if (!e.dataTransfer.files?.length) return;
    e.preventDefault();
    void importFiles(e.dataTransfer.files);
  };

  const handleExportCatalog = () => {
    const json = exportSymbolsToJson(symbols.map(stripCompiledSymbol));
    downloadTextFile("praxis-symbols.json", json, "application/json");
  };

  const toggleFolder = (name: string) => {
    if (isSearching) return;
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };
  const toggleAllFolders = () => {
    setQuery("");
    setCollapsedFolders(hasExpanded ? new Set(allFolders.map((f) => f.name)) : new Set());
  };

  const isProperties = propertiesOpen && activeInspector !== null;
  const rootPadding = treeRowPadding(0);

  return (
    <>
      <aside
        ref={asideRef}
        aria-label={isProperties ? "Properties" : "Assets"}
        onDragOver={(e) => {
          if (!isProperties && Array.from(e.dataTransfer.types).includes("Files")) {
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
          }
        }}
        onDrop={isProperties ? undefined : handleFileDrop}
        className="group/right-panel relative flex min-h-0 shrink-0 flex-col border-l border-line"
        style={{ width: `${width}px`, maxWidth: "calc(100% - 160px)" }}
      >
        <PanelResizeHandle
          asideRef={asideRef}
          spec={ASSETS_PANEL_WIDTH_SPEC}
          width={width}
          label={isProperties ? "Resize properties panel" : "Resize assets panel"}
          onSaveWidth={saveWidth}
          onDragWidthChange={setDragWidth}
        />

        {isProperties ? (
          <SchematicPropertiesPanel
            widgets={activeInspector.selectedWidgets}
            connections={activeInspector.selectedConnections}
            onPatch={activeInspector.onPatch}
            onConnectionAction={activeInspector.onConnectionAction}
            onBackToAssets={showAssetsPanel}
          />
        ) : (
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept=".svg,.json,image/svg+xml,application/json"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files) void importFiles(e.target.files);
                e.target.value = "";
              }}
            />
            <PanelSearchHeader
              query={query}
              onQueryChange={(next) => { setQuery(next); setImportStatus(null); }}
              ariaLabel="Search assets"
              actionsClassName="group-hover/right-panel:opacity-100"
              actions={
                <>
                  <IconButton
                    icon={Add}
                    label="Add new symbol"
                    onClick={() => setEditorState({ open: true, symbol: null })}
                  />
                  <IconButton
                    icon={Upload}
                    label="Import SVG or JSON symbols"
                    onClick={() => fileInputRef.current?.click()}
                  />
                  <IconButton
                    icon={Download}
                    label="Export symbols JSON"
                    onClick={handleExportCatalog}
                  />
                  <IconButton
                    icon={CollapseAll}
                    label={hasExpanded ? "Collapse all" : "Expand all"}
                    onClick={toggleAllFolders}
                  />
                </>
              }
            />

            {importStatus && (
              <div
                role="status"
                className="flex items-center justify-between border-b border-line px-2.5 py-1 text-[11px] text-neutral-400"
              >
                <span className="truncate">{importStatus}</span>
                <button
                  type="button"
                  onClick={() => setImportStatus(null)}
                  className="ml-2 text-neutral-500 hover:text-neutral-200"
                >
                  Dismiss
                </button>
              </div>
            )}

            {visibleFolders.length === 0 ? (
              <div role="status" className="px-2.5 py-2 text-[13px] text-neutral-400">
                No matches
              </div>
            ) : (
              <ScrollArea contentClassName="px-1 pb-1">
                <div className="flex flex-col gap-px">
                  {visibleFolders.map((folder) => {
                    const isOpen = isSearching || !collapsedFolders.has(folder.name);
                    return (
                      <div key={folder.name} className="flex flex-col gap-px">
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          onClick={() => toggleFolder(folder.name)}
                          style={{ paddingLeft: rootPadding }}
                          className={cn(TREE_ROW_CLASS, "text-neutral-400 hover:bg-surface-hover hover:text-neutral-200")}
                        >
                          <span className="flex shrink-0 items-center gap-0.5">
                            <ChevronRight size={16} className={cn("shrink-0 text-neutral-500", isOpen && "rotate-90")} />
                            <Folder size={16} className="shrink-0 text-neutral-400" />
                          </span>
                          <span className="truncate">{folder.name}</span>
                        </button>

                        {isOpen && (
                          <TreeBranch guideLeft={rootPadding + 8}>
                            <div
                              role="list"
                              style={{ paddingLeft: treeRowPadding(1) }}
                              className="flex flex-wrap gap-0.5 py-0.5 pr-1"
                            >
                              {folder.items.map((asset) => {
                                const sym = symbolById.get(asset.id);
                                const tile = (
                                  <div
                                    role="listitem"
                                    title={asset.name}
                                    draggable
                                    onDragStart={(e) => {
                                      writeDraggedAsset(e.dataTransfer, asset.id);
                                      e.dataTransfer.effectAllowed = "copy";
                                    }}
                                    className="flex w-16 cursor-grab flex-col items-center gap-1 rounded-[2px] px-1 py-1 text-neutral-400 select-none hover:bg-surface-hover hover:text-neutral-200 active:cursor-grabbing"
                                  >
                                    <span className="w-full truncate text-center text-[11px] leading-tight">
                                      {asset.name}
                                    </span>
                                    <span className="flex h-7 items-center justify-center">
                                      <AssetPreview id={asset.id} symbol={sym} />
                                    </span>
                                  </div>
                                );

                                if (!sym) return <div key={asset.id}>{tile}</div>;

                                return (
                                  <ContextMenu.Root key={asset.id}>
                                    <ContextMenu.Trigger>{tile}</ContextMenu.Trigger>
                                    <ContextMenu.Portal>
                                      <ContextMenu.Positioner className="z-50">
                                        <ContextMenu.Popup className={POPUP_CLASS}>
                                          <ContextMenuItem
                                            icon={Edit}
                                            label="Edit symbol"
                                            onClick={() => setEditorState({ open: true, symbol: sym })}
                                          />
                                          <ContextMenuItem
                                            icon={Download}
                                            label="Export SVG"
                                            onClick={() => downloadTextFile(`${sym.id}.svg`, sym.svg, "image/svg+xml")}
                                          />
                                          <ContextMenuItem
                                            icon={Download}
                                            label="Export JSON"
                                            onClick={() =>
                                              downloadTextFile(
                                                `${sym.id}.json`,
                                                exportSymbolsToJson([stripCompiledSymbol(sym)]),
                                                "application/json",
                                              )
                                            }
                                          />
                                          {(!sym.builtIn || sym.overridden) && (
                                            <>
                                              <ContextMenuSeparator />
                                              <ContextMenuItem
                                                icon={sym.builtIn ? Reset : TrashCan}
                                                label={sym.builtIn ? "Reset to default" : "Delete symbol"}
                                                onClick={() => removeCustomSymbol(sym.id)}
                                              />
                                            </>
                                          )}
                                        </ContextMenu.Popup>
                                      </ContextMenu.Positioner>
                                    </ContextMenu.Portal>
                                  </ContextMenu.Root>
                                );
                              })}
                            </div>
                          </TreeBranch>
                        )}
                      </div>
                    );
                  })}
                </div>
              </ScrollArea>
            )}
          </>
        )}
      </aside>
      <SymbolEditorDialog
        open={editorState.open}
        symbol={editorState.symbol}
        onOpenChange={(open) => setEditorState((prev) => ({ ...prev, open }))}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-20 ring-1 ring-inset ring-accent/70"
      />
    </>
  );
}

function SchematicRailActions() {
  const { editingWorkspaceId, toggleWorkspaceEdit } = useDashboard();
  const workspace = useActiveSchematic();
  if (!workspace) return null;

  const isEditing = editingWorkspaceId === workspace.id;
  return (
    <IconButton
      icon={Edit}
      label={isEditing ? "Exit edit mode" : "Edit"}
      active={isEditing}
      // Do not change: active edit button must keep solid blue background and white icon.
      activeClassName="bg-accent text-white hover:brightness-110"
      onClick={() => toggleWorkspaceEdit(workspace.id)}
    />
  );
}

export function RightPanel() {
  return (
    <Suspense fallback={null}>
      <SchematicEditPanel />
    </Suspense>
  );
}

export function RightRail() {
  return (
    <aside
      aria-label="Secondary rail"
      className="flex w-9 shrink-0 flex-col items-center justify-between border-l border-line py-1"
    >
      <div className="flex flex-col items-center gap-0.5">
        <IconButton icon={OverflowMenuHorizontal} label="More options" />
        <Suspense fallback={null}>
          <SchematicRailActions />
        </Suspense>
      </div>

      <IconButton icon={ContainerImage} label="Events" />
    </aside>
  );
}
