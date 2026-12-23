"use client";

import { ContextMenu } from "@base-ui/react/context-menu";
import {
  AddAlt,
  ChevronRight,
  CollapseAll,
  Folder,
  Search,
  SettingsAdjust,
} from "@carbon/icons-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  useCallback,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent,
} from "react";
import { IconButton } from "@/components/ui/icon-button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/cn";
import { itemHref, matchRouteId } from "@/lib/dashboard-routes";
import { useCollapsedGroups, useIsHydrated, useTreeLayout } from "@/lib/storage";
import {
  ancestorsOf,
  applyTreeLayout,
  filterTree,
  getVisibleIds,
  indexTree,
  isGroup,
  type DropTarget,
  type TreeNode,
} from "@/lib/tree";
import { FOCUS_RING } from "@/lib/ui";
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

const ROW_BASE_PADDING = 6;
const ROW_INDENT_STEP = 23;

const ROW_CLASS = cn(
  "relative flex h-6.5 w-full cursor-pointer select-none items-center gap-2 rounded-[2px] pr-1.5 text-left text-[13px]",
  FOCUS_RING,
);
const MULTI_SELECTED_CLASS = "bg-accent/35 text-white hover:bg-accent/45";
const CONTEXT_ROW_CLASS = "outline-1 -outline-offset-1 outline-accent/70";

function DropLine({
  position,
  insetLeft,
}: {
  position: "before" | "after";
  insetLeft: number;
}) {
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

type TreeRenderContext = {
  basePath: string;
  openIds: ReadonlySet<string>;
  activeId?: string;
  activeAncestors: ReadonlySet<string>;
  selectedIds: ReadonlySet<string>;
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
  ctx: TreeRenderContext;
  depth?: number;
}) {
  const hasSiblingGroups = nodes.some(isGroup);
  const paddingLeft = ROW_BASE_PADDING + depth * ROW_INDENT_STEP;
  const guideLeft = paddingLeft + 8;

  return nodes.map((node) => {
    const isDragging = ctx.draggedIds.has(node.id);
    const isContextRow = ctx.contextRowId === node.id;
    const dropPosition =
      ctx.dropTarget?.kind === "node" && ctx.dropTarget.id === node.id
        ? ctx.dropTarget.position
        : null;
    const multiSelected = ctx.selectedIds.has(node.id);

    if (isGroup(node)) {
      const isOpen = ctx.openIds.has(node.id);
      const hasChildren = node.children.length > 0;
      const hasActive = ctx.activeAncestors.has(node.id);
      const dropInside = dropPosition === "inside";
      const highlighted = hasActive || dropInside || multiSelected;

      return (
        <div
          key={node.id}
          className={cn("flex flex-col gap-px", isDragging && "opacity-40")}
        >
          <button
            type="button"
            data-tree-row={node.id}
            data-selected={multiSelected || undefined}
            aria-expanded={hasChildren ? isOpen : undefined}
            draggable={ctx.canDrag}
            onDragStart={(e) => ctx.onDragStart(node.id, e)}
            onDragOver={(e) => ctx.onDragOver(node, e)}
            onDrop={ctx.onDrop}
            onDragEnd={ctx.onDragEnd}
            onClick={(e) => ctx.onRowClick(node, e)}
            style={{ paddingLeft }}
            className={cn(
              ROW_CLASS,
              isContextRow && CONTEXT_ROW_CLASS,
              dropInside
                ? "bg-accent/15 text-white ring-1 ring-inset ring-accent/70"
                : multiSelected
                  ? MULTI_SELECTED_CLASS
                  : hasActive
                    ? cn(
                        "text-white hover:bg-surface-hover",
                        isContextRow && "bg-surface-hover",
                      )
                    : cn(
                        "text-neutral-400 hover:bg-surface-hover hover:text-neutral-200",
                        isContextRow && "bg-surface-hover text-neutral-200",
                      ),
            )}
          >
            {dropPosition === "before" && (
              <DropLine position="before" insetLeft={paddingLeft} />
            )}
            {dropPosition === "after" && (
              <DropLine position="after" insetLeft={paddingLeft} />
            )}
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
              <Folder
                size={16}
                className={cn(
                  "shrink-0",
                  highlighted ? "text-white" : "text-neutral-400",
                )}
              />
            </span>
            <span className="truncate">{node.name}</span>
          </button>

          {hasChildren && isOpen && (
            <div className="relative flex flex-col gap-px">
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-0 bottom-0 w-px bg-line-subtle"
                style={{ left: guideLeft }}
              />
              <TreeRows nodes={node.children} ctx={ctx} depth={depth + 1} />
            </div>
          )}
        </div>
      );
    }

    const Icon = node.icon;
    const active = ctx.activeId === node.id;

    return (
      <Link
        key={node.id}
        href={itemHref(ctx.basePath, node.id)}
        data-tree-row={node.id}
        data-selected={multiSelected || undefined}
        aria-current={active ? "page" : undefined}
        draggable={ctx.canDrag}
        onDragStart={(e) => ctx.onDragStart(node.id, e)}
        onDragOver={(e) => ctx.onDragOver(node, e)}
        onDrop={ctx.onDrop}
        onDragEnd={ctx.onDragEnd}
        onClick={(e) => ctx.onRowClick(node, e)}
        style={{ paddingLeft }}
        className={cn(
          ROW_CLASS,
          isDragging && "opacity-40",
          isContextRow && CONTEXT_ROW_CLASS,
          multiSelected
            ? MULTI_SELECTED_CLASS
            : active
              ? "bg-surface-active text-white hover:bg-surface-hover"
              : cn(
                  "text-neutral-400 hover:bg-surface-hover hover:text-neutral-200",
                  isContextRow && "bg-surface-hover text-neutral-200",
                ),
        )}
      >
        {dropPosition === "before" && (
          <DropLine position="before" insetLeft={paddingLeft} />
        )}
        {dropPosition === "after" && (
          <DropLine position="after" insetLeft={paddingLeft} />
        )}
        {(hasSiblingGroups || Icon) && (
          <span
            className={cn(
              "flex shrink-0 items-center",
              hasSiblingGroups && Icon && "gap-0.5",
            )}
          >
            {hasSiblingGroups && (
              <span aria-hidden="true" className="w-4 shrink-0" />
            )}
            {Icon && (
              <Icon
                size={16}
                className={cn(
                  "shrink-0",
                  multiSelected || active ? "text-white" : "text-neutral-400",
                )}
              />
            )}
          </span>
        )}
        <span className={cn("truncate", node.mono && "font-mono")}>
          {node.name}
        </span>
      </Link>
    );
  });
}

export function SidebarTree({
  storageKey,
  rootLabel,
  basePath,
  tree,
  onCreate,
  onRename,
  onOpenProperties,
  onArchive,
  onShare,
}: {
  storageKey: string;
  rootLabel: string;
  basePath: string;
  tree: readonly TreeNode[];
  /** Open the create flow, optionally inside a given group. */
  onCreate?: (parentId?: string) => void;
  onRename?: (node: TreeNode) => void;
  /** Edit the node's properties (name, description, …). */
  onOpenProperties?: (node: TreeNode) => void;
  onArchive?: (nodes: TreeNode[]) => void;
  onShare?: (nodes: TreeNode[]) => void;
}) {
  const hydrated = useIsHydrated();
  const pathname = usePathname();
  const activeId = matchRouteId(pathname, basePath) ?? undefined;
  const [query, setQuery] = useState("");
  const [menuTarget, setMenuTarget] = useState<TreeMenuTarget | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const treeRef = useRef<HTMLDivElement>(null);

  const [layout, setLayout] = useTreeLayout(storageKey);
  const { collapsedIds, setCollapsed, expandGroup, toggleGroup } =
    useCollapsedGroups(storageKey);

  const baseIndex = useMemo(() => indexTree(tree), [tree]);
  const orderedTree = useMemo(
    () => applyTreeLayout(tree, layout, baseIndex),
    [tree, layout, baseIndex],
  );
  const currentIndex = useMemo(() => indexTree(orderedTree), [orderedTree]);

  const isSearching = query.trim().length > 0;
  const visibleTree = useMemo(
    () => (isSearching ? filterTree(orderedTree, query) : orderedTree),
    [isSearching, orderedTree, query],
  );
  const openIds = useMemo(() => {
    if (isSearching) return new Set(indexTree(visibleTree).groupIds);
    return new Set(
      currentIndex.groupIds.filter((id) => !collapsedIds.has(id)),
    );
  }, [isSearching, visibleTree, currentIndex.groupIds, collapsedIds]);

  const visibleIds = useMemo(
    () => getVisibleIds(visibleTree, openIds),
    [visibleTree, openIds],
  );

  const activeAncestors = useMemo(
    () =>
      activeId
        ? new Set(ancestorsOf(currentIndex, activeId).map((g) => g.id))
        : new Set<string>(),
    [currentIndex, activeId],
  );

  const hasExpanded = currentIndex.groupIds.some(
    (id) =>
      !collapsedIds.has(id) && (currentIndex.childrenOf.get(id)?.length ?? 0) > 0,
  );

  const copyEntries = useCallback(
    (entries: readonly TreeMenuEntry[], field: CopyField) => {
      if (entries.length === 0) return;
      void navigator.clipboard
        ?.writeText(formatEntries(entries, field, rootLabel))
        .catch(() => {});
    },
    [rootLabel],
  );

  const handleToggleGroup = useCallback(
    (id: string) => {
      if (!isSearching) toggleGroup(id);
    },
    [isSearching, toggleGroup],
  );

  const selection = useTreeSelection({
    index: currentIndex,
    visibleIds,
    openIds,
    treeRef,
    onToggleGroup: handleToggleGroup,
    onCopy: copyEntries,
    onRename,
  });

  const dnd = useTreeDnd({
    baseIndex,
    currentIndex,
    layout,
    openIds,
    disabled: isSearching,
    treeRef,
    onLayoutChange: setLayout,
    onExpandGroup: expandGroup,
  });

  const toggleAll = () => {
    setQuery("");
    if (hasExpanded) {
      selection.clearSelection();
      setCollapsed(currentIndex.groupIds);
    } else {
      setCollapsed([]);
    }
  };

  const handleTreeContextMenu = (
    e: MouseEvent<HTMLDivElement> & { preventBaseUIHandler?: () => void },
  ) => {
    const row =
      e.target instanceof Element
        ? e.target.closest<HTMLElement>("[data-tree-row]")
        : null;
    const rowId = row?.dataset.treeRow;

    if (!rowId) {
      // Empty area only offers "New item"; skip the menu when there's nothing to create.
      if (onCreate) setMenuTarget({ kind: "background" });
      else e.preventBaseUIHandler?.();
      return;
    }

    setMenuTarget({
      kind: "nodes",
      rowId,
      entries: selection.selectForContextMenu(rowId),
    });
  };

  const renderContext: TreeRenderContext = {
    basePath,
    openIds,
    activeId,
    activeAncestors,
    selectedIds: selection.selectedIds,
    canDrag: !isSearching,
    draggedIds: dnd.draggedSet,
    dropTarget: dnd.dropTarget,
    contextRowId:
      menuOpen && menuTarget?.kind === "nodes" ? menuTarget.rowId : undefined,
    onRowClick: (node, e) =>
      selection.handleRowClick(
        node,
        e,
        isGroup(node) ? (clicked) => handleToggleGroup(clicked.id) : undefined,
      ),
    onDragStart: (id, e) =>
      dnd.handleNodeDragStart(id, selection.selectedIds, e),
    onDragOver: dnd.handleNodeDragOver,
    onDrop: dnd.handleDrop,
    onDragEnd: dnd.clearDrag,
  };

  const menuActions: TreeMenuActions = {
    onCopy: copyEntries,
    onCreate,
    onRename,
    onOpenProperties,
    onArchive,
    onShare,
  };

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

          <div className="flex shrink-0 items-center gap-0.5">
            <IconButton
              icon={CollapseAll}
              label={hasExpanded ? "Collapse all" : "Expand all"}
              onClick={toggleAll}
            />
            <IconButton icon={SettingsAdjust} label="Filter" />
            <IconButton
              icon={AddAlt}
              label="New item"
              onClick={() => onCreate?.()}
            />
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
              !(
                e.target instanceof Element &&
                e.target.closest("[data-tree-row]")
              )
            ) {
              selection.clearSelection();
            }
          }}
          className="flex min-h-0 flex-1 flex-col"
        >
          {!hydrated ? null : visibleTree.length === 0 ? (
            isSearching ? (
              <div
                role="status"
                className="px-2.5 py-2 text-[13px] text-neutral-400"
              >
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
