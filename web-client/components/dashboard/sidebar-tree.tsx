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
import { useMemo, useRef, useState, type DragEvent, type MouseEvent, type ReactNode } from "react";
import { IconButton } from "@/components/ui/icon-button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { TREE_ROW_CLASS, TreeBranch, treeRowPadding } from "@/components/ui/tree-row";
import { cn } from "@/lib/cn";
import { itemHref, matchRouteId } from "@/lib/nodes";
import {
  ancestorsOf,
  expandCollapsed,
  filterTree,
  formatTreeEntries,
  getVisibleIds,
  indexTree,
  isGroup,
  toggleCollapsed,
  type CopyField,
  type ResolvedDrop,
  type TreeEntry,
  type TreeIndex,
  type TreeNode,
  type TreePrefs,
} from "@/lib/tree";
import { TreeContextMenuPopup, type TreeMenuTarget } from "./tree-context-menu";
import { useTreeDnd } from "./use-tree-dnd";
import { useTreeSelection } from "./use-tree-selection";

const EMPTY_SET: ReadonlySet<string> = new Set();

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

function rowTone({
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
  if (multiSelected) return "bg-accent/35 text-white hover:bg-accent/45";
  if (active) return "bg-surface-active text-white hover:bg-surface-hover";
  if (hasActive) return cn("text-white hover:bg-surface-hover", isContextRow && "bg-surface-hover");
  return cn(
    "text-neutral-400 hover:bg-surface-hover hover:text-neutral-200",
    isContextRow && "bg-surface-hover text-neutral-200",
  );
}

export function SidebarTree({
  rootLabel,
  basePath,
  orderedTree,
  baseIndex,
  prefs,
  onUpdatePrefs,
  linkLeaves = true,
  localReparent = false,
  pendingIds = EMPTY_SET,
  onCommitDrop,
  onPopulateDragData,
  onCreate,
  onEdit,
  onArchive,
}: {
  rootLabel: string;
  basePath: string;
  orderedTree: readonly TreeNode[];
  baseIndex?: TreeIndex;
  prefs: TreePrefs;
  onUpdatePrefs: (updater: (prev: TreePrefs) => TreePrefs) => void;
  linkLeaves?: boolean;
  localReparent?: boolean;
  pendingIds?: ReadonlySet<string>;
  onCommitDrop: (drop: ResolvedDrop) => void;
  onPopulateDragData?: (ids: readonly string[], e: DragEvent<HTMLElement>) => boolean;
  onCreate?: (parentId?: string) => void;
  onEdit?: (node: TreeNode) => void;
  onArchive?: (nodes: TreeNode[]) => void;
}) {
  const activeId = matchRouteId(usePathname(), basePath) ?? undefined;
  const [query, setQuery] = useState("");
  const [menuTarget, setMenuTarget] = useState<TreeMenuTarget | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const treeRef = useRef<HTMLDivElement>(null);

  const collapsedIds = useMemo(() => new Set(prefs.collapsed), [prefs.collapsed]);
  const currentIndex = useMemo(() => indexTree(orderedTree), [orderedTree]);
  const isSearching = query.trim().length > 0;
  const isGroupOpen = (id: string) => isSearching || !collapsedIds.has(id);

  const visibleTree = useMemo(
    () => (isSearching ? filterTree(orderedTree, query, rootLabel) : orderedTree),
    [isSearching, orderedTree, query, rootLabel],
  );
  const visibleIds = useMemo(
    () => getVisibleIds(visibleTree, (id) => isSearching || !collapsedIds.has(id)),
    [visibleTree, isSearching, collapsedIds],
  );
  const activeAncestors = useMemo(
    () => (activeId ? new Set(ancestorsOf(currentIndex, activeId).map((g) => g.id)) : EMPTY_SET),
    [currentIndex, activeId],
  );

  const hasExpanded = currentIndex.groupIds.some(
    (id) => !collapsedIds.has(id) && (currentIndex.childrenOf.get(id)?.length ?? 0) > 0,
  );

  const toggleGroup = (id: string) => {
    if (!isSearching) onUpdatePrefs((prev) => toggleCollapsed(prev, id));
  };
  const expandGroup = (id: string) => onUpdatePrefs((prev) => expandCollapsed(prev, id));

  const copyEntries = (entries: readonly TreeEntry[], field: CopyField) => {
    if (entries.length > 0) {
      void navigator.clipboard
        ?.writeText(formatTreeEntries(entries, field, rootLabel))
        .catch(() => {});
    }
  };

  const selection = useTreeSelection({
    index: currentIndex,
    visibleIds,
    isGroupOpen,
    treeRef,
    selectLeafOnClick: !linkLeaves,
    onToggleGroup: toggleGroup,
    onCopy: copyEntries,
    onEdit,
  });

  const dnd = useTreeDnd({
    baseIndex,
    currentIndex,
    prefs,
    isGroupOpen,
    disabled: isSearching,
    localReparent,
    treeRef,
    onCommitDrop,
    onExpandGroup: expandGroup,
    onPopulateDragData,
  });

  const toggleAll = () => {
    setQuery("");
    if (hasExpanded) {
      selection.clearSelection();
      onUpdatePrefs((prev) => ({ ...prev, collapsed: [...currentIndex.groupIds] }));
    } else {
      onUpdatePrefs((prev) => ({ ...prev, collapsed: [] }));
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

  const contextRowId = menuOpen && menuTarget?.kind === "nodes" ? menuTarget.rowId : undefined;
  const canDragGroup = !isSearching;
  const canDragLeaf = !isSearching || Boolean(onPopulateDragData);

  const renderRows = (nodes: readonly TreeNode[], depth = 0): ReactNode => {
    const hasSiblingGroups = nodes.some(isGroup);
    const paddingLeft = treeRowPadding(depth);
    const guideLeft = paddingLeft + 8;

    return nodes.map((node) => {
      const isDragging = dnd.draggedSet.has(node.id);
      const isContextRow = contextRowId === node.id;
      const dropPos =
        dnd.dropTarget?.kind === "node" && dnd.dropTarget.id === node.id
          ? dnd.dropTarget.position
          : null;
      const multiSelected = selection.selectedIds.has(node.id);
      const isPending = pendingIds.has(node.id);
      const groupNode = isGroup(node);

      const rowProps = {
        "data-tree-row": node.id,
        "data-selected": multiSelected || undefined,
        draggable: (groupNode ? canDragGroup : canDragLeaf) && !isPending,
        onDragStart: (e: DragEvent<HTMLElement>) =>
          dnd.handleNodeDragStart(node.id, selection.selectedIds, e),
        onDragOver: (e: DragEvent<HTMLElement>) => dnd.handleNodeDragOver(node, e),
        onDrop: dnd.handleDrop,
        onDragEnd: dnd.clearDrag,
        onClick: (e: MouseEvent<HTMLElement>) =>
          selection.handleRowClick(node, e, groupNode ? (n) => toggleGroup(n.id) : undefined),
        style: { paddingLeft },
      };

      const dropLine =
        dropPos === "before" || dropPos === "after" ? (
          <span
            aria-hidden="true"
            className={cn(
              "pointer-events-none absolute right-1.5 z-10 h-0.5 rounded-full bg-accent",
              dropPos === "before" ? "-top-px" : "-bottom-px",
            )}
            style={{ left: paddingLeft }}
          />
        ) : null;

      if (groupNode) {
        const isOpen = isGroupOpen(node.id);
        const hasChildren = node.children.length > 0;
        const hasActive = activeAncestors.has(node.id);
        const dropInside = dropPos === "inside";
        const highlighted = hasActive || dropInside || multiSelected;

        return (
          <div key={node.id} className={cn("flex flex-col gap-px", isDragging && "opacity-40")}>
            <button
              type="button"
              aria-expanded={hasChildren ? isOpen : undefined}
              {...rowProps}
              className={cn(
                TREE_ROW_CLASS,
                isContextRow && "outline-1 -outline-offset-1 outline-accent/70",
                rowTone({ dropInside, multiSelected, hasActive, isContextRow }),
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
              <TreeBranch guideLeft={guideLeft}>{renderRows(node.children, depth + 1)}</TreeBranch>
            )}
          </div>
        );
      }

      const active = linkLeaves && activeId === node.id;
      const className = cn(
        TREE_ROW_CLASS,
        isDragging && "opacity-40",
        isContextRow && "outline-1 -outline-offset-1 outline-accent/70",
        rowTone({ multiSelected, active, isContextRow }),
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
              <NodeIcon icon={node.icon} pending={isPending} highlighted={multiSelected || active} />
            </span>
          )}
          <span className={cn("truncate", node.mono && "font-mono")}>{node.name}</span>
        </>
      );

      return linkLeaves ? (
        <Link
          key={node.id}
          href={itemHref(basePath, node.id)}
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
                {renderRows(visibleTree)}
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
        <TreeContextMenuPopup
          target={menuTarget}
          actions={{ onCopy: copyEntries, onCreate, onEdit, onArchive }}
        />
      </ContextMenu.Root>
    </>
  );
}
