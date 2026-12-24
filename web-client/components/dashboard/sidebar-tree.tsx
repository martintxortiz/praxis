"use client";

import { ContextMenu } from "@base-ui/react/context-menu";
import {
  AddAlt,
  ChevronRight,
  CollapseAll,
  Folder,
  Search,
  SettingsAdjust,
  type CarbonIconType,
} from "@carbon/icons-react";
import { CircularDots } from "loading-dev";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useMemo, useRef, useState, type DragEvent, type MouseEvent } from "react";
import { IconButton } from "@/components/ui/icon-button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { TREE_ROW_CLASS, TreeBranch, treeRowPadding } from "@/components/ui/tree-row";
import { cn } from "@/lib/cn";
import { itemHref, matchRouteId } from "@/lib/nodes";
import {
  ancestorsOf,
  filterTree,
  getVisibleIds,
  indexTree,
  isGroup,
  type DropTarget,
  type ResolvedDrop,
  type TreeIndex,
  type TreeNode,
  type TreePrefs,
} from "@/lib/tree";
import {
  formatEntries,
  TreeContextMenuPopup,
  type CopyField,
  type TreeMenuActions,
  type TreeMenuEntry,
  type TreeMenuTarget,
} from "./tree-context-menu";
import { useTreeDnd } from "./use-tree-dnd";
import { useTreeSelection } from "./use-tree-selection";

const MULTI_SELECTED_CLASS = "bg-accent/35 text-white hover:bg-accent/45";
const CONTEXT_ROW_CLASS = "outline-1 -outline-offset-1 outline-accent/70";
const EMPTY_SET: ReadonlySet<string> = new Set();

function DropLine({ position, insetLeft }: { position: "before" | "after"; insetLeft: number }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute right-1.5 z-10 h-0.5 rounded-full bg-accent",
        position === "before" ? "-top-px" : "-bottom-px",
      )}
      style={{ left: insetLeft }}
    />
  );
}

function NodeIcon({
  icon: Icon,
  pending,
  highlighted,
}: {
  icon?: CarbonIconType;
  pending: boolean;
  highlighted: boolean;
}) {
  const color = highlighted ? "text-white" : "text-neutral-400";
  if (pending) return <CircularDots size={16} className={cn("shrink-0", color)} />;
  return Icon ? <Icon size={16} className={cn("shrink-0", color)} /> : null;
}

function rowToneClass({
  dropInside,
  multiSelected,
  active,
  hasActive,
  isContextRow,
}: {
  dropInside?: boolean;
  multiSelected: boolean;
  active?: boolean;
  hasActive?: boolean;
  isContextRow: boolean;
}) {
  if (dropInside) return "bg-accent/15 text-white ring-1 ring-inset ring-accent/70";
  if (multiSelected) return MULTI_SELECTED_CLASS;
  if (active) return "bg-surface-active text-white hover:bg-surface-hover";
  if (hasActive) return cn("text-white hover:bg-surface-hover", isContextRow && "bg-surface-hover");
  return cn(
    "text-neutral-400 hover:bg-surface-hover hover:text-neutral-200",
    isContextRow && "bg-surface-hover text-neutral-200",
  );
}

type RenderContext = {
  basePath: string;
  linkLeaves: boolean;
  openIds: ReadonlySet<string>;
  activeId?: string;
  activeAncestors: ReadonlySet<string>;
  selectedIds: ReadonlySet<string>;
  pendingIds: ReadonlySet<string>;
  canDrag: boolean;
  draggedIds: ReadonlySet<string>;
  dropTarget: DropTarget | null;
  contextRowId?: string;
  onRowClick: (node: TreeNode, e: MouseEvent<HTMLElement>) => void;
  onDragStart: (id: string, e: DragEvent<HTMLElement>) => void;
  onDragOver: (node: TreeNode, e: DragEvent<HTMLElement>) => void;
  onDrop: (e: DragEvent<HTMLElement>) => void;
  onDragEnd: () => void;
};

function TreeRows({
  nodes,
  ctx,
  depth = 0,
}: {
  nodes: readonly TreeNode[];
  ctx: RenderContext;
  depth?: number;
}) {
  const hasSiblingGroups = nodes.some(isGroup);
  const paddingLeft = treeRowPadding(depth);
  const guideLeft = paddingLeft + 8;

  return nodes.map((node) => {
    const isDragging = ctx.draggedIds.has(node.id);
    const isContextRow = ctx.contextRowId === node.id;
    const dropPosition =
      ctx.dropTarget?.kind === "node" && ctx.dropTarget.id === node.id
        ? ctx.dropTarget.position
        : null;
    const multiSelected = ctx.selectedIds.has(node.id);
    const isPending = ctx.pendingIds.has(node.id);

    const rowProps = {
      "data-tree-row": node.id,
      "data-selected": multiSelected || undefined,
      draggable: ctx.canDrag && !isPending,
      onDragStart: (e: DragEvent<HTMLElement>) => ctx.onDragStart(node.id, e),
      onDragOver: (e: DragEvent<HTMLElement>) => ctx.onDragOver(node, e),
      onDrop: ctx.onDrop,
      onDragEnd: ctx.onDragEnd,
      onClick: (e: MouseEvent<HTMLElement>) => ctx.onRowClick(node, e),
      style: { paddingLeft },
    };

    const dropLine =
      dropPosition === "before" || dropPosition === "after" ? (
        <DropLine position={dropPosition} insetLeft={paddingLeft} />
      ) : null;

    if (isGroup(node)) {
      const isOpen = ctx.openIds.has(node.id);
      const hasChildren = node.children.length > 0;
      const hasActive = ctx.activeAncestors.has(node.id);
      const dropInside = dropPosition === "inside";
      const highlighted = hasActive || dropInside || multiSelected;

      return (
        <div key={node.id} className={cn("flex flex-col gap-px", isDragging && "opacity-40")}>
          <button
            type="button"
            aria-expanded={hasChildren ? isOpen : undefined}
            {...rowProps}
            className={cn(
              TREE_ROW_CLASS,
              isContextRow && CONTEXT_ROW_CLASS,
              rowToneClass({ dropInside, multiSelected, hasActive, isContextRow }),
            )}
          >
            {dropLine}
            <span className="flex shrink-0 items-center gap-0.5">
              {hasChildren ? (
                <ChevronRight
                  size={16}
                  className={cn(
                    "shrink-0",
                    isOpen && "rotate-90",
                    highlighted ? "text-white" : "text-neutral-500",
                  )}
                />
              ) : (
                <span aria-hidden="true" className="w-4 shrink-0" />
              )}
              <NodeIcon icon={Folder} pending={isPending} highlighted={highlighted} />
            </span>
            <span className="truncate">{node.name}</span>
          </button>

          {hasChildren && isOpen && (
            <TreeBranch guideLeft={guideLeft}>
              <TreeRows nodes={node.children} ctx={ctx} depth={depth + 1} />
            </TreeBranch>
          )}
        </div>
      );
    }

    const active = ctx.linkLeaves && ctx.activeId === node.id;
    const className = cn(
      TREE_ROW_CLASS,
      isDragging && "opacity-40",
      isContextRow && CONTEXT_ROW_CLASS,
      rowToneClass({ multiSelected, active, isContextRow }),
    );
    const content = (
      <>
        {dropLine}
        {(hasSiblingGroups || node.icon || isPending) && (
          <span
            className={cn(
              "flex shrink-0 items-center",
              hasSiblingGroups && (node.icon || isPending) && "gap-0.5",
            )}
          >
            {hasSiblingGroups && <span aria-hidden="true" className="w-4 shrink-0" />}
            <NodeIcon
              icon={node.icon}
              pending={isPending}
              highlighted={multiSelected || active}
            />
          </span>
        )}
        <span className={cn("truncate", node.mono && "font-mono")}>{node.name}</span>
      </>
    );

    return ctx.linkLeaves ? (
      <Link
        key={node.id}
        href={itemHref(ctx.basePath, node.id)}
        aria-current={active ? "page" : undefined}
        {...rowProps}
        className={className}
      >
        {content}
      </Link>
    ) : (
      <button key={node.id} type="button" {...rowProps} className={className}>
        {content}
      </button>
    );
  });
}

export function SidebarTree({
  rootLabel,
  basePath,
  orderedTree,
  baseIndex,
  prefs,
  collapsedIds,
  linkLeaves = true,
  localReparent = false,
  pendingIds = EMPTY_SET,
  onToggleGroup,
  onExpandGroup,
  onSetCollapsed,
  onCommitDrop,
  onCreate,
  onEdit,
  onArchive,
  onShare,
}: {
  rootLabel: string;
  basePath: string;
  orderedTree: readonly TreeNode[];
  baseIndex?: TreeIndex;
  prefs: TreePrefs;
  collapsedIds: ReadonlySet<string>;
  linkLeaves?: boolean;
  localReparent?: boolean;
  pendingIds?: ReadonlySet<string>;
  onToggleGroup: (id: string) => void;
  onExpandGroup: (id: string) => void;
  onSetCollapsed: (ids: Iterable<string>) => void;
  onCommitDrop: (drop: ResolvedDrop) => void;
  onCreate?: (parentId?: string) => void;
  onEdit?: (node: TreeNode) => void;
  onArchive?: (nodes: TreeNode[]) => void;
  onShare?: (nodes: TreeNode[]) => void;
}) {
  const pathname = usePathname();
  const activeId = matchRouteId(pathname, basePath) ?? undefined;
  const [query, setQuery] = useState("");
  const [menuTarget, setMenuTarget] = useState<TreeMenuTarget | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const treeRef = useRef<HTMLDivElement>(null);

  const currentIndex = useMemo(() => indexTree(orderedTree), [orderedTree]);
  const isSearching = query.trim().length > 0;
  const visibleTree = useMemo(
    () => (isSearching ? filterTree(orderedTree, query, rootLabel) : orderedTree),
    [isSearching, orderedTree, query, rootLabel],
  );
  const openIds = useMemo(
    () =>
      isSearching
        ? new Set(indexTree(visibleTree).groupIds)
        : new Set(currentIndex.groupIds.filter((id) => !collapsedIds.has(id))),
    [isSearching, visibleTree, currentIndex.groupIds, collapsedIds],
  );
  const visibleIds = useMemo(() => getVisibleIds(visibleTree, openIds), [visibleTree, openIds]);
  const activeAncestors = useMemo(
    () => (activeId ? new Set(ancestorsOf(currentIndex, activeId).map((g) => g.id)) : EMPTY_SET),
    [currentIndex, activeId],
  );

  const hasExpanded = currentIndex.groupIds.some(
    (id) => !collapsedIds.has(id) && (currentIndex.childrenOf.get(id)?.length ?? 0) > 0,
  );

  const copyEntries = useCallback(
    (entries: readonly TreeMenuEntry[], field: CopyField) => {
      if (entries.length === 0) return;
      void navigator.clipboard?.writeText(formatEntries(entries, field, rootLabel)).catch(() => {});
    },
    [rootLabel],
  );

  const handleToggleGroup = useCallback(
    (id: string) => {
      if (!isSearching) onToggleGroup(id);
    },
    [isSearching, onToggleGroup],
  );

  const selection = useTreeSelection({
    index: currentIndex,
    visibleIds,
    openIds,
    treeRef,
    selectLeafOnClick: !linkLeaves,
    onToggleGroup: handleToggleGroup,
    onCopy: copyEntries,
    onEdit,
  });

  const dnd = useTreeDnd({
    baseIndex,
    currentIndex,
    prefs,
    openIds,
    disabled: isSearching,
    localReparent,
    treeRef,
    onCommitDrop,
    onExpandGroup,
  });

  const toggleAll = () => {
    setQuery("");
    if (hasExpanded) {
      selection.clearSelection();
      onSetCollapsed(currentIndex.groupIds);
    } else {
      onSetCollapsed([]);
    }
  };

  const handleTreeContextMenu = (
    e: MouseEvent<HTMLDivElement> & { preventBaseUIHandler?: () => void },
  ) => {
    const rowId =
      e.target instanceof Element
        ? e.target.closest<HTMLElement>("[data-tree-row]")?.dataset.treeRow
        : undefined;

    if (!rowId) {
      if (onCreate) setMenuTarget({ kind: "background" });
      else e.preventBaseUIHandler?.();
      return;
    }

    setMenuTarget({ kind: "nodes", rowId, entries: selection.selectForContextMenu(rowId) });
  };

  const renderContext: RenderContext = {
    basePath,
    linkLeaves,
    openIds,
    activeId,
    activeAncestors,
    selectedIds: selection.selectedIds,
    pendingIds,
    canDrag: !isSearching,
    draggedIds: dnd.draggedSet,
    dropTarget: dnd.dropTarget,
    contextRowId: menuOpen && menuTarget?.kind === "nodes" ? menuTarget.rowId : undefined,
    onRowClick: (node, e) =>
      selection.handleRowClick(
        node,
        e,
        isGroup(node) ? (clicked) => handleToggleGroup(clicked.id) : undefined,
      ),
    onDragStart: (id, e) => dnd.handleNodeDragStart(id, selection.selectedIds, e),
    onDragOver: dnd.handleNodeDragOver,
    onDrop: dnd.handleDrop,
    onDragEnd: dnd.clearDrag,
  };

  const menuActions: TreeMenuActions = { onCopy: copyEntries, onCreate, onEdit, onArchive, onShare };

  return (
    <>
      <div className="shrink-0 px-1 pt-1 pb-px">
        <div className="flex h-7 items-center justify-between gap-0.5 text-[13px] text-neutral-400">
          <label className="flex h-7 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-[2px] px-1.5 text-neutral-400 hover:bg-surface-hover hover:text-neutral-200 focus-within:cursor-text focus-within:bg-surface-hover focus-within:text-white">
            <Search size={16} aria-hidden="true" className="shrink-0" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setQuery("");
                  e.currentTarget.blur();
                }
              }}
              placeholder="Search"
              aria-label={`Search ${rootLabel.toLowerCase()}`}
              className="w-full min-w-0 cursor-pointer truncate bg-transparent text-[13px] text-current placeholder:text-current placeholder:text-ellipsis focus:cursor-text focus:outline-none focus:placeholder:text-transparent"
            />
          </label>

          <div className="flex shrink-0 items-center gap-0.5 opacity-0 group-hover/sidebar:opacity-100 focus-within:opacity-100">
            <IconButton
              icon={CollapseAll}
              label={hasExpanded ? "Collapse all" : "Expand all"}
              onClick={toggleAll}
            />
            <IconButton icon={SettingsAdjust} label="Filter" />
            <IconButton icon={AddAlt} label="New item" onClick={() => onCreate?.()} />
          </div>
        </div>
      </div>

      <ContextMenu.Root onOpenChange={setMenuOpen}>
        <ContextMenu.Trigger
          ref={treeRef}
          onContextMenu={handleTreeContextMenu}
          onKeyDown={selection.handleKeyDown}
          onDragOver={dnd.handleRootDragOver}
          onDragLeave={dnd.handleDragLeave}
          onDrop={dnd.handleDrop}
          onClick={(e) => {
            if (
              e.target instanceof Node &&
              treeRef.current?.contains(e.target) &&
              !(e.target instanceof Element && e.target.closest("[data-tree-row]"))
            ) {
              selection.clearSelection();
            }
          }}
          className="flex min-h-0 flex-1 flex-col"
        >
          {visibleTree.length === 0 ? (
            isSearching ? (
              <div role="status" className="px-2.5 py-2 text-[13px] text-neutral-400">
                No matches
              </div>
            ) : null
          ) : (
            <ScrollArea contentClassName="px-1 pb-1">
              <div className="flex flex-col gap-px">
                <TreeRows nodes={visibleTree} ctx={renderContext} />
                {dnd.dropTarget?.kind === "root" && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none mx-1.5 mt-0.5 h-0.5 rounded-full bg-accent"
                  />
                )}
              </div>
            </ScrollArea>
          )}
        </ContextMenu.Trigger>
        <TreeContextMenuPopup target={menuTarget} actions={menuActions} />
      </ContextMenu.Root>
    </>
  );
}
