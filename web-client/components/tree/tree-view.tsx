import { ContextMenu } from "@kobalte/core/context-menu";
import { createEffect, createMemo, createSignal, flush, For, Show, untrack } from "solid-js";
import { IconButton } from "@/components/ui/icon-button";
import { AddAltIcon, CollapseAllIcon, SettingsAdjustIcon } from "@/components/ui/icons";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SearchHeader } from "@/components/ui/search-header";
import { copyText } from "@/components/ui/toast";
import { createRowsInView, rowsHeight, treeIndent } from "@/components/ui/tree-row";
import { cn } from "@/lib/cn";
import { toggled } from "@/lib/values";
import { RowContent, rowClass, type RowLook } from "./row";
import { ROOT, ancestorsOf, isWithin, rowAfterKey, rowsOf, searchTree, type Drop, type Tree, type TreeNode, type TreeRow } from "./tree";
import { createTreeDrag } from "./tree-drag";
import { TreeMenu, type CopiedField, type TreeActions } from "./tree-menu";
import { NO_PREFS, withDrop, withOpened, type TreePrefs } from "./tree-prefs";
import { createTreeSelection } from "./tree-selection";

const isSameLook = (a: RowLook, b: RowLook) =>
  a.isSelected === b.isSelected &&
  a.isActive === b.isActive &&
  a.isMenuOpen === b.isMenuOpen &&
  a.leadsToActive === b.leadsToActive &&
  a.dropAt === b.dropAt;

export function TreeView(props: {
  label: string;
  tree: Tree;
  prefs?: TreePrefs;
  setPrefs?: (change: (current: TreePrefs) => TreePrefs) => void;
  hrefOf?: (id: string) => string;
  activeId?: string;
  isPending?: (id: string) => boolean;
  actions?: TreeActions;
  onSelectionChange?: (nodes: readonly TreeNode[]) => void;
  onOpen?: (id: string) => void;
  onMove?: (drop: Drop) => void;
  onDragOut?: (ids: ReadonlySet<string>, transfer: DataTransfer) => boolean;
}) {
  const [query, setQuery] = createSignal("");
  const [menu, setMenu] = createSignal<{ readonly rowId?: string; readonly nodes: readonly TreeNode[] }>({ nodes: [] });
  const [isMenuOpen, setMenuOpen] = createSignal(false);
  const [focusedId, setFocusedId] = createSignal<string | undefined>();
  const [isSearchFocused, setSearchFocused] = createSignal(false);
  let container: HTMLElement | undefined;
  let pressed: EventTarget | null = null;
  const actions: TreeActions = untrack(() => props.actions) ?? {};
  const remove = actions.onDelete ?? actions.onArchive;

  const prefs = () => props.prefs ?? NO_PREFS;
  const setPrefs = (change: (current: TreePrefs) => TreePrefs) => props.setPrefs?.(change);
  const isSearching = () => query().trim() !== "";
  const closedIds = createMemo(() => new Set(isSearching() ? [] : prefs().collapsed));
  const isOpen = (id: string) => !closedIds().has(id);
  const rows = createMemo(() => rowsOf(searchTree(props.tree.roots, query(), props.label), isOpen));
  const visible = createMemo(() => rows().map((row) => row.node));

  // Enter in the search field opens the first item that was found.
  const firstMatch = createMemo(() => (isSearching() && isSearchFocused() ? visible().find((node) => !node.isGroup) : undefined));

  const activeFolders = createMemo(() => new Set(props.activeId ? ancestorsOf(props.tree, props.activeId).map((node) => node.id) : []));
  const folders = createMemo(() => [...props.tree.byId.values()].filter((node) => node.isGroup));
  const collapsedSet = createMemo(() => new Set(prefs().collapsed));
  const hasOpenFolder = createMemo(() => folders().some((node) => node.children.length > 0 && !collapsedSet().has(node.id)));

  const visibleIndex = createMemo(() => {
    const indexById = new Map<string, number>();
    const all = visible();
    for (let i = 0; i < all.length; i++) indexById.set(all[i].id, i);
    return indexById;
  });
  const isVisible = (id?: string) => (id !== undefined ? visibleIndex().has(id) : false);
  const tabStopId = createMemo(() => [focusedId(), props.activeId].find(isVisible) ?? visible()[0]?.id);

  const { scrollRef, first, end } = createRowsInView(() => rows().length);
  const shown = createMemo(() => {
    const all = rows();
    const start = Math.max(0, first());
    const stop = Math.min(all.length, end());
    const result: { row: (typeof all)[number]; index: number }[] = [];
    const tabId = tabStopId();
    const tabIdx = tabId !== undefined ? visibleIndex().get(tabId) : undefined;
    if (tabIdx !== undefined && tabIdx < start) result.push({ row: all[tabIdx], index: tabIdx });
    for (let index = start; index < stop; index++) result.push({ row: all[index], index });
    if (tabIdx !== undefined && tabIdx >= stop) result.push({ row: all[tabIdx], index: tabIdx });
    return result;
  });
  const branches = createMemo(() => {
    const all = rows();
    const start = first();
    const stop = Math.min(all.length, end());
    const result: { row: (typeof all)[number]; index: number }[] = [];
    for (let index = 0; index < stop; index++) {
      const row = all[index];
      if (row.contentCount > 0 && index + row.contentCount >= start) result.push({ row, index });
    }
    return result;
  });

  const selectable = createMemo(() => visible().filter((node) => !node.isSearchAncestor));
  const selection = createTreeSelection(selectable);
  const drag = createTreeDrag({
    tree: () => props.tree,
    isOpen,
    canDrop: () => !isSearching() && props.onMove !== undefined,
    onOpen: (id) => setPrefs((current) => withOpened(current, id)),
    onDrop: (drop) => {
      const { tree } = props;
      setPrefs((current) => withOpened(withDrop(current, tree, drop), drop.parentId));
      if (drop.movedIds.length > 0) props.onMove?.(drop);
    },
  });
  const isDragged = (id: string) => drag.draggedIds().size > 0 && isWithin(props.tree, id, drag.draggedIds());

  const toggleFolder = (id: string) => {
    if (!isSearching()) setPrefs((current) => ({ ...current, collapsed: [...toggled(new Set(current.collapsed), id)] }));
  };
  const toggleAll = () => {
    const collapsed = hasOpenFolder() ? folders().map((node) => node.id) : [];
    setQuery("");
    if (hasOpenFolder()) selection.clear();
    setPrefs((current) => ({ ...current, collapsed }));
  };
  const copy = (nodes: readonly TreeNode[], field: CopiedField) => {
    const pathOf = (node: TreeNode) => `/${[props.label, ...ancestorsOf(props.tree, node.id).map((folder) => folder.name), node.name].join("/")}`;
    const lines = nodes.map((node) => (field === "path" ? pathOf(node) : field === "id" && node.showsKey ? (node.key ?? "") : node[field]));
    return copyText(lines.join("\n"));
  };
  const targetsOf = (rowId?: string) => {
    const ids = selection.selectedIds();
    return selectable().filter((node) => (rowId === undefined || ids.has(rowId) ? ids.has(node.id) : node.id === rowId));
  };
  createEffect(
    () => (props.onSelectionChange ? targetsOf() : null),
    (nodes) => {
      if (nodes) props.onSelectionChange?.(nodes);
    },
  );
  const selectOnly = (node: TreeNode) =>
    selection.select(props.hrefOf || props.onOpen || (node.isGroup && !props.onSelectionChange) ? [] : [node.id], node.id);
  const nodeAt = (target: EventTarget | null) => props.tree.byId.get(rowAt(target)?.dataset.treeRow ?? "");

  const handleClick = (e: MouseEvent) => {
    const node = nodeAt(e.target);
    if (!node) return selection.clear();
    if (selection.clickWithKeys(node.id, e, props.onOpen && props.activeId)) return;
    selectOnly(node);
    if (node.isGroup) toggleFolder(node.id);
    else props.onOpen?.(node.id);
  };

  const openMenu = () => {
    const rowId = nodeAt(pressed)?.id;
    if (rowId === undefined) return setMenu({ nodes: [] });
    setMenu({ rowId, nodes: targetsOf(rowId) });
    if (!selection.selectedIds().has(rowId)) selection.select([], rowId);
  };

  // The row that takes the focus is always in the page, also when it is far outside the view.
  const showRow = (id: string) => {
    setFocusedId(id);
    flush();
    return container?.querySelector<HTMLElement>(`[data-tree-row="${CSS.escape(id)}"]`);
  };
  const openFirstMatch = () => {
    const match = firstMatch();
    const row = match && showRow(match.id);
    if (document.activeElement instanceof HTMLElement && row) document.activeElement.blur();
    row?.click();
  };
  const focusFirstRow = () => {
    const row = firstMatch() ?? visible()[0];
    if (row) showRow(row.id)?.focus();
  };

  const handleKey = (e: KeyboardEvent) => {
    const row = nodeAt(document.activeElement);
    const key = e.key.toLowerCase();
    const targets = targetsOf(row?.id);

    if (e.ctrlKey || e.metaKey) {
      if (key === "a")
        selection.select(
          selectable().map((node) => node.id),
          null,
        );
      else if (key === "c" && targets.length > 0) void copy(targets, "name");
      else return;
    } else if (key === "f2" && actions.onEdit && targets.length === 1) {
      actions.onEdit(targets[0]);
    } else if (key === "delete" && remove && targets.length > 0) {
      remove(targets);
    } else if (key === "escape") {
      return selection.clear();
    } else if ((key === "enter" || key === " ") && row && !hrefOf(row)) {
      rowAt(document.activeElement)?.click();
    } else if (row?.children.length && !isSearching() && key === (isOpen(row.id) ? "arrowleft" : "arrowright")) {
      toggleFolder(row.id);
    } else {
      const next = rowAfterKey(visible(), row?.id, e.key);
      if (!next) return;
      showRow(next.id)?.focus();
      if (e.shiftKey) selection.selectRange(next.id, false, row?.id);
      else selectOnly(next);
    }
    e.preventDefault();
  };

  const startDrag = (e: DragEvent) => {
    const id = nodeAt(e.target)?.id;
    if (!id || !e.dataTransfer) return;
    const ids = selection.selectedIds().has(id) ? selection.selectedIds() : new Set([id]);
    drag.start(ids);
    setFocusedId(id);
    e.dataTransfer.setData("text/plain", [...ids].join());
    e.dataTransfer.effectAllowed = props.onDragOut?.(ids, e.dataTransfer) ? "copyMove" : "move";
  };

  const hrefOf = (node: TreeNode) => (node.isGroup ? undefined : props.hrefOf?.(node.id));
  const lookOf = ({ id }: TreeNode): RowLook => {
    const target = drag.target();
    return {
      isSelected: selection.selectedIds().has(id),
      isActive: props.activeId === id,
      isMenuOpen: (isMenuOpen() && menu().rowId === id) || firstMatch()?.id === id,
      leadsToActive: activeFolders().has(id),
      dropAt: target?.id === id ? target.position : null,
    };
  };

  const Row = (row: TreeRow & { readonly index: number }) => {
    const isPending = () => props.isPending?.(row.node.id) ?? false;
    const canDrag = () => !isPending() && ((props.onMove && !isSearching()) || (!row.node.isGroup && Boolean(props.onDragOut)));
    const look = createMemo(() => lookOf(row.node), { equals: isSameLook });
    return (
      <a
        href={hrefOf(row.node)}
        data-tree-row={row.node.id}
        role="treeitem"
        tabindex={row.node.id === tabStopId() ? 0 : -1}
        aria-level={row.depth + 1}
        aria-posinset={row.position}
        aria-setsize={row.siblingCount}
        aria-selected={look().isSelected ? "true" : "false"}
        aria-expanded={row.node.children.length === 0 ? undefined : isOpen(row.node.id) ? "true" : "false"}
        aria-current={look().isActive ? (props.hrefOf ? "page" : "true") : undefined}
        aria-busy={isPending() ? "true" : undefined}
        draggable={canDrag() ? "true" : "false"}
        style={{ position: "absolute", top: rowsHeight(row.index), "padding-left": `${treeIndent(row.depth)}px` }}
        class={cn(rowClass(look()), isDragged(row.node.id) && "opacity-40")}
      >
        <RowContent
          node={row.node}
          look={look()}
          depth={row.depth}
          isOpen={isOpen(row.node.id)}
          isPending={isPending()}
          hasFolderBeside={row.hasFolderBeside}
        />
      </a>
    );
  };

  return (
    <>
      <SearchHeader
        label={`Search ${props.label.toLowerCase()}`}
        query={query()}
        onQueryChange={(text) => {
          selection.clear();
          setQuery(text);
        }}
        onEnter={openFirstMatch}
        onArrowDown={focusFirstRow}
        onFocusChange={setSearchFocused}
      >
        <IconButton icon={CollapseAllIcon} label={hasOpenFolder() ? "Collapse all" : "Expand all"} onClick={toggleAll} />
        <IconButton icon={SettingsAdjustIcon} label="Filter" disabled />
        <Show when={actions.onCreate}>
          <IconButton icon={AddAltIcon} label="New item" onClick={() => actions.onCreate?.()} />
        </Show>
      </SearchHeader>

      <ContextMenu
        onOpenChange={(isOpening) => {
          if (isOpening) openMenu();
          setMenuOpen(isOpening);
        }}
      >
        <ContextMenu.Trigger<"div">
          ref={(element) => (container = element)}
          onPointerDown={(e) => (pressed = e.target)}
          onContextMenu={(e) => {
            pressed = e.target;
            if (!nodeAt(e.target) && !actions.onCreate) e.preventDefault();
          }}
          onClick={handleClick}
          onKeyDown={handleKey}
          onDragStart={startDrag}
          onDragOver={(e) => {
            const element = rowAt(e.target);
            const node = nodeAt(element ?? null);
            drag.over(e, node && element ? { node, element } : undefined);
          }}
          onDragLeave={(e) => {
            if (!(e.relatedTarget instanceof Node && container?.contains(e.relatedTarget))) drag.leave();
          }}
          onDrop={drag.drop}
          onDragEnd={drag.end}
          class="flex min-h-0 flex-1 flex-col"
        >
          <Show
            when={rows().length > 0}
            fallback={
              <div role="status" class="px-2.5 py-2 text-[13px] text-neutral-400">
                {isSearching() ? "No matches" : `No ${props.label.toLowerCase()} yet`}
              </div>
            }
          >
            <ScrollArea ref={scrollRef} class="scroll-py-px px-1 pt-px pb-1">
              <div
                role="tree"
                aria-label={props.label}
                aria-multiselectable="true"
                onFocusIn={(e) => setFocusedId(rowAt(e.target)?.dataset.treeRow)}
                class="relative"
                style={{ height: rowsHeight(rows().length) }}
              >
                <For each={branches()} keyed={({ row }) => row.node.id}>
                  {(branch) => (
                    <span
                      aria-hidden="true"
                      class={cn("pointer-events-none absolute w-px bg-line-subtle", isDragged(branch().row.node.id) && "opacity-40")}
                      style={{
                        left: `${treeIndent(branch().row.depth) + 8}px`,
                        top: rowsHeight(branch().index + 1),
                        height: `calc(${rowsHeight(branch().row.contentCount)} - 1px)`,
                      }}
                    />
                  )}
                </For>
                <For each={shown()} keyed={({ row }) => row.node.id}>
                  {(item) => <Row {...item().row} index={item().index} />}
                </For>
                <Show when={drag.target()?.id === ROOT}>
                  <div aria-hidden="true" class="pointer-events-none absolute inset-x-1.5 top-full mt-0.5 h-0.5 rounded-full bg-accent" />
                </Show>
              </div>
            </ScrollArea>
          </Show>
        </ContextMenu.Trigger>
        <TreeMenu nodes={menu().nodes} folderId={menu().rowId} actions={actions} onCopy={(nodes, field) => void copy(nodes, field)} />
      </ContextMenu>
    </>
  );
}

const rowAt = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement>("[data-tree-row]") : null);
