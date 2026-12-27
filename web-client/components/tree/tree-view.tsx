"use client";

import { ContextMenu } from "@base-ui/react/context-menu";
import { AddAlt, CollapseAll, SettingsAdjust } from "@carbon/icons-react";
import Link from "next/link";
import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { IconButton } from "@/components/ui/icon-button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SearchHeader } from "@/components/ui/search-header";
import { showToast, type ToastOptions } from "@/components/ui/toast";
import { rowsHeight, treeIndent } from "@/components/ui/tree-row";
import { cn } from "@/lib/cn";
import { toggled } from "@/lib/values";
import { RowContent, rowClass, type RowLook } from "./row";
import { ROOT, ancestorsOf, flatten, isWithin, rowAfterKey, rowsOf, searchTree, type Drop, type Tree, type TreeNode, type TreeRow } from "./tree";
import { TreeMenu, type CopiedField, type TreeActions } from "./tree-menu";
import { withDrop, withOpened, type TreePrefs } from "./tree-prefs";
import { useRowsInView } from "./use-rows-in-view";
import { useTreeDrag } from "./use-tree-drag";
import type { SetTreePrefs } from "./use-tree-prefs";
import { useTreeSelection } from "./use-tree-selection";

const NOTHING: ReadonlySet<string> = new Set();
export const COPY_BLOCKED: ToastOptions = { type: "error", text: "Couldn’t copy, because the browser blocked access to the clipboard." };

/** Searchable tree with folders, multiple selection, drag and drop, and a context menu. */
export function TreeView({
  label,
  tree,
  prefs,
  setPrefs,
  hrefOf,
  activeId,
  pendingIds = NOTHING,
  onMove,
  onDragOut,
  onCreate,
  onSend,
  onEdit,
  onGroup,
  onArchive,
}: TreeActions & {
  label: string;
  tree: Tree;
  prefs: TreePrefs;
  setPrefs: SetTreePrefs;
  /** Address of an item. Without it, clicking an item selects it. */
  hrefOf?: (id: string) => string;
  /** The item whose page is open. */
  activeId?: string;
  /** Items that are being changed on the server. */
  pendingIds?: ReadonlySet<string>;
  /** Items were dropped in another folder. The order within folders is already taken care of. */
  onMove: (drop: Drop) => void;
  /** Adds data for places outside the tree where the items can be dropped. Returns whether there was any. */
  onDragOut?: (ids: ReadonlySet<string>, transfer: DataTransfer) => boolean;
}) {
  const [query, setQuery] = useState("");
  const [menu, setMenu] = useState<{ readonly rowId?: string; readonly nodes: readonly TreeNode[] } | null>(null);
  const [isMenuOpen, setMenuOpen] = useState(false);
  const [focusedId, setFocusedId] = useState<string>();
  const containerRef = useRef<HTMLDivElement>(null);

  const isSearching = query.trim() !== "";
  const { rows, visible, closedIds } = useMemo(() => {
    const closedIds = new Set(isSearching ? [] : prefs.collapsed);
    const rows = rowsOf(searchTree(tree.roots, query, label), (id) => !closedIds.has(id));
    return { rows, visible: rows.map((row) => row.node), closedIds };
  }, [tree, query, isSearching, prefs.collapsed, label]);
  const isOpen = (id: string) => !closedIds.has(id);

  const activeFolders = useMemo(() => new Set(activeId ? ancestorsOf(tree, activeId).map((node) => node.id) : []), [tree, activeId]);
  const folders = flatten(tree.roots).filter((node) => node.isGroup);
  const hasOpenFolder = folders.some((node) => node.children.length > 0 && !prefs.collapsed.includes(node.id));

  /** The tree is one tab stop: the row that had the focus last, otherwise the open item. The arrow keys do the rest. */
  const isVisible = (id?: string) => visible.some((node) => node.id === id);
  const tabStopId = [focusedId, activeId].find(isVisible) ?? visible[0]?.id;

  /** Only the rows in view are rendered, and the tab stop, because the browser takes the focus away from a row that is removed. */
  const { scrollRef, first, end } = useRowsInView(rows.length);
  const shown = rows.map((row, index) => ({ row, index })).filter(({ row, index }) => (index >= first && index < end) || row.node.id === tabStopId);

  const selection = useTreeSelection(visible);
  const drag = useTreeDrag({
    tree,
    isOpen,
    canDrop: !isSearching,
    onOpen: (id) => setPrefs((current) => withOpened(current, id)),
    onDrop: (drop) => {
      setPrefs((current) => withOpened(withDrop(current, tree, drop), drop.parentId));
      if (drop.movedIds.length > 0) onMove(drop);
    },
  });

  const toggleFolder = (id: string) => {
    if (!isSearching) setPrefs((current) => ({ ...current, collapsed: [...toggled(new Set(current.collapsed), id)] }));
  };
  const toggleAll = () => {
    setQuery("");
    if (hasOpenFolder) selection.clear();
    setPrefs((current) => ({ ...current, collapsed: hasOpenFolder ? folders.map((node) => node.id) : [] }));
  };
  const copy = async (nodes: readonly TreeNode[], field: CopiedField) => {
    const pathOf = (node: TreeNode) => `/${[label, ...ancestorsOf(tree, node.id).map((folder) => folder.name), node.name].join("/")}`;
    const lines = nodes.map((node) => (field === "path" ? pathOf(node) : field === "id" && node.showsKey ? (node.key ?? "") : node[field]));
    try {
      await navigator.clipboard.writeText(lines.join("\n")); // Without HTTPS there is no clipboard, which also ends up below.
    } catch {
      showToast(COPY_BLOCKED);
    }
  };
  /** The selection if the row is part of it, otherwise only the row. */
  const targetsOf = (rowId?: string) =>
    visible.filter((node) => (rowId === undefined || selection.selectedIds.has(rowId) ? selection.selectedIds.has(node.id) : node.id === rowId));

  const clickRow = (node: TreeNode) => {
    selection.select(hrefOf || node.isGroup ? [] : [node.id], node.id);
    if (node.isGroup) toggleFolder(node.id);
  };

  const openMenu = (target: EventTarget | null) => {
    const rowId = rowIdOf(target);
    if (rowId === undefined) {
      setMenu({ nodes: [] });
      return Boolean(onCreate);
    }
    setMenu({ rowId, nodes: targetsOf(rowId) });
    if (!selection.selectedIds.has(rowId)) selection.select([], rowId);
    return true;
  };

  const handleKey = (e: KeyboardEvent<HTMLDivElement>) => {
    // Menus are outside the tree on the page, but React still sends their key presses here.
    if (!(e.target instanceof Node && e.currentTarget.contains(e.target))) return;
    const rowId = rowIdOf(document.activeElement);
    const row = rowId === undefined ? undefined : tree.byId.get(rowId);
    const key = e.key.toLowerCase();
    const targets = targetsOf(rowId);

    if (e.ctrlKey || e.metaKey) {
      if (key === "a")
        selection.select(
          visible.map((node) => node.id),
          null,
        );
      else if (key === "c" && targets.length > 0) copy(targets, "name");
      else return;
    } else if (key === "f2" && onEdit && targets.length === 1) {
      onEdit(targets[0]);
    } else if (key === "escape") {
      return selection.clear();
    } else if (row?.children.length && !isSearching && key === (isOpen(row.id) ? "arrowleft" : "arrowright")) {
      toggleFolder(row.id);
    } else {
      const next = rowAfterKey(visible, rowId, e.key);
      if (!next) return;
      flushSync(() => setFocusedId(next.id)); // Renders the row if it was out of view.
      containerRef.current?.querySelector<HTMLElement>(`[data-tree-row="${CSS.escape(next.id)}"]`)?.focus();
      if (e.shiftKey) selection.selectRange(next.id, false, rowId);
      else selection.select(hrefOf || next.isGroup ? [] : [next.id], next.id);
    }
    e.preventDefault();
  };

  const renderRow = ({ node, depth, position, siblingCount, hasFolderBeside }: TreeRow, index: number) => {
    const { id, isGroup, children } = node;
    const isPending = pendingIds.has(id);
    const isActive = Boolean(hrefOf) && activeId === id;
    const dropAt = drag.target?.id === id ? drag.target.position : null;
    const look: RowLook = {
      isSelected: selection.selectedIds.has(id),
      isActive,
      isMenuOpen: isMenuOpen && menu?.rowId === id,
      leadsToActive: activeFolders.has(id),
      dropAt,
    };

    const row = {
      "data-tree-row": id,
      role: "treeitem",
      tabIndex: id === tabStopId ? 0 : -1,
      "aria-level": depth + 1,
      "aria-posinset": position,
      "aria-setsize": siblingCount,
      "aria-selected": look.isSelected,
      "aria-busy": isPending,
      draggable: !isPending && (!isSearching || (!isGroup && Boolean(onDragOut))),
      style: { position: "absolute" as const, top: rowsHeight(index), paddingLeft: treeIndent(depth) },
      className: cn(rowClass(look), isWithin(tree, id, drag.draggedIds) && "opacity-40"),
      children: <RowContent node={node} look={look} depth={depth} isOpen={isOpen(id)} isPending={isPending} hasFolderBeside={hasFolderBeside} />,
      onClick: (e: React.MouseEvent) => {
        if (!selection.clickWithKeys(id, e)) clickRow(node);
      },
      onDragStart: (e: React.DragEvent) => {
        const ids = selection.selectedIds.has(id) ? selection.selectedIds : new Set([id]);
        drag.start(ids);
        setFocusedId(id); // Keeps the row when the tree scrolls, because the browser only reports the end of the drag to a row that exists.
        e.dataTransfer.setData("text/plain", [...ids].join());
        e.dataTransfer.effectAllowed = onDragOut?.(ids, e.dataTransfer) ? "copyMove" : "move";
      },
      onDragOver: (e: React.DragEvent<HTMLElement>) => drag.dragOverRow(e, node),
      onDragEnd: drag.end,
    };

    if (!isGroup) {
      return hrefOf ? (
        <Link key={id} href={hrefOf(id)} aria-current={isActive ? "page" : undefined} {...row} />
      ) : (
        <button key={id} type="button" {...row} />
      );
    }
    return <button key={id} type="button" aria-expanded={children.length > 0 ? isOpen(id) : undefined} {...row} />;
  };

  /** A line beside the contents of an open folder, which shows how far the folder reaches. */
  const renderBranch = ({ node, depth, contentCount }: TreeRow, index: number) =>
    contentCount > 0 &&
    index < end &&
    index + contentCount >= first && (
      <span
        key={`branch ${node.id}`}
        aria-hidden="true"
        className={cn("pointer-events-none absolute w-px bg-line-subtle", isWithin(tree, node.id, drag.draggedIds) && "opacity-40")}
        style={{ left: treeIndent(depth) + 8, top: rowsHeight(index + 1), height: `calc(${rowsHeight(contentCount)} - 1px)` }}
      />
    );

  return (
    <>
      <SearchHeader label={`Search ${label.toLowerCase()}`} query={query} onQueryChange={setQuery}>
        <IconButton icon={CollapseAll} label={hasOpenFolder ? "Collapse all" : "Expand all"} onClick={toggleAll} />
        {/* TODO: filtering does nothing yet. */}
        <IconButton icon={SettingsAdjust} label="Filter" disabled />
        {onCreate && <IconButton icon={AddAlt} label="New item" onClick={() => onCreate()} />}
      </SearchHeader>

      <ContextMenu.Root
        onOpenChange={(open, details) => {
          if (open && !openMenu(details.event.target)) details.cancel();
          else setMenuOpen(open);
        }}
      >
        <ContextMenu.Trigger
          ref={containerRef}
          onKeyDown={handleKey}
          onDragOver={(e) => {
            if (rowIdOf(e.target) === undefined) drag.dragOverSpace(e);
          }}
          onDragLeave={drag.leave}
          onDrop={drag.drop}
          onClick={(e) => {
            if (containerRef.current?.contains(e.target as Node) && rowIdOf(e.target) === undefined) selection.clear();
          }}
          className="flex min-h-0 flex-1 flex-col"
        >
          {rows.length > 0 ? (
            <ScrollArea ref={scrollRef} className="px-1 pt-px pb-1 scroll-py-px">
              <div
                role="tree"
                aria-label={label}
                aria-multiselectable
                onFocus={(e) => setFocusedId(rowIdOf(e.target))}
                className="relative"
                style={{ height: rowsHeight(rows.length) }}
              >
                {rows.map(renderBranch)}
                {shown.map(({ row, index }) => renderRow(row, index))}
                {drag.target?.id === ROOT && (
                  <div aria-hidden="true" className="pointer-events-none absolute inset-x-1.5 top-full mt-0.5 h-0.5 rounded-full bg-accent" />
                )}
              </div>
            </ScrollArea>
          ) : (
            <div role="status" className="px-2.5 py-2 text-[13px] text-neutral-400">
              {isSearching ? "No matches" : `No ${label.toLowerCase()} yet`}
            </div>
          )}
        </ContextMenu.Trigger>
        {menu && (
          <TreeMenu nodes={menu.nodes} onCopy={copy} onCreate={onCreate} onSend={onSend} onEdit={onEdit} onGroup={onGroup} onArchive={onArchive} />
        )}
      </ContextMenu.Root>
    </>
  );
}

const rowIdOf = (target: EventTarget | null) =>
  target instanceof Element ? target.closest<HTMLElement>("[data-tree-row]")?.dataset.treeRow : undefined;
