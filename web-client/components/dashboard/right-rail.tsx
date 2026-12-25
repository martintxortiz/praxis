"use client";

import {
  ChevronRight,
  CollapseAll,
  ContainerImage,
  Edit,
  Folder,
  OverflowMenuHorizontal,
} from "@carbon/icons-react";
import { usePathname } from "next/navigation";
import { Suspense, use, useRef, useState } from "react";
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
  SCHEMATIC_STYLE,
  filterAssetFolders,
  writeDraggedAsset,
  type SchematicAssetType,
} from "@/lib/schematic";
import { useDashboard } from "./dashboard-provider";
import { SchematicPropertiesPanel } from "./schematic-properties-panel";

function useActiveSchematic() {
  const { workspacesPromise } = useDashboard();
  const route = parseDashboardRoute(usePathname());
  if (route?.tab !== "explorer") return null;
  const workspace = findLeafNode(use(workspacesPromise), route.id);
  return workspace?.type === "SCHEMATIC" ? workspace : null;
}

function AssetPreview({ id }: { id: SchematicAssetType }) {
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
  if (id === "flow-valve") {
    return (
      <svg viewBox="10 10 44 44" aria-hidden="true" className="h-7 w-7 shrink-0">
        <g
          transform="translate(32 32)"
          fill="none"
          stroke={SCHEMATIC_STYLE.boxStroke}
          strokeWidth="1.35"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="0" cy="0" r="20" />
          <circle cx="0" cy="0" r="16" />
          <rect
            x="-20"
            y="-1.7"
            width="40"
            height="3.4"
            fill={SCHEMATIC_STYLE.boxStroke}
            stroke="none"
          />
        </g>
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

function SchematicEditPanel() {
  const workspace = useActiveSchematic();
  const { editingWorkspaceId, propertiesOpen, schematicInspector, showAssetsPanel } = useDashboard();
  const asideRef = useRef<HTMLElement>(null);
  const { width, setDragWidth, saveWidth } = useResizablePanel(
    ASSETS_PANEL_WIDTH_KEY,
    ASSETS_PANEL_WIDTH_SPEC,
  );
  const [query, setQuery] = useState("");
  const [collapsedFolders, setCollapsedFolders] = useState<ReadonlySet<string>>(() => new Set());

  if (!workspace || editingWorkspaceId !== workspace.id) return null;

  const activeInspector =
    schematicInspector &&
    schematicInspector.workspaceId === workspace.id &&
    (schematicInspector.selectedWidgets.length > 0 || schematicInspector.selectedConnections.length > 0)
      ? schematicInspector
      : null;

  const isSearching = query.trim().length > 0;
  const allFolders = filterAssetFolders("");
  const visibleFolders = isSearching ? filterAssetFolders(query) : allFolders;
  const hasExpanded = allFolders.some((f) => !collapsedFolders.has(f.name));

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
            onBackToAssets={showAssetsPanel}
          />
        ) : (
          <>
            <PanelSearchHeader
              query={query}
              onQueryChange={setQuery}
              ariaLabel="Search assets"
              actionsClassName="group-hover/right-panel:opacity-100"
              actions={
                <IconButton
                  icon={CollapseAll}
                  label={hasExpanded ? "Collapse all" : "Expand all"}
                  onClick={toggleAllFolders}
                />
              }
            />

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
                              {folder.items.map((asset) => (
                                <div
                                  key={asset.id}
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
                                    <AssetPreview id={asset.id} />
                                  </span>
                                </div>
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
          </>
        )}
      </aside>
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
