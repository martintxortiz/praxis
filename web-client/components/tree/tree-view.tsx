import { ContextMenu } from "@kobalte/core/context-menu";
import { createEffect, createMemo, createSignal, flush, For, Show, untrack } from "solid-js";
import { IconButton } from "@/components/ui/icon-button";
import { AddAltIcon, CollapseAllIcon, SettingsAdjustIcon } from "@/components/ui/icons";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SearchHeader } from "@/components/ui/search-header";
import { showToast, type ToastOptions } from "@/components/ui/toast";
import { rowsHeight, treeIndent } from "@/components/ui/tree-row";
import { cn } from "@/lib/cn";
import { toggled } from "@/lib/values";
import { RowContent, rowClass, type RowLook } from "./row";
import { createRowsInView } from "./rows-in-view";
import { ROOT, ancestorsOf, flatten, isWithin, rowAfterKey, rowsOf, searchTree, type Drop, type Tree, type TreeNode, type TreeRow } from "./tree";
import { createTreeDrag } from "./tree-drag";
import { TreeMenu, type CopiedField, type TreeActions } from "./tree-menu";
import { withDrop, withOpened, type TreePrefs } from "./tree-prefs";
import { createTreeSelection } from "./tree-selection";

export const COPY_BLOCKED: ToastOptions = { type: "error", text: "Couldn’t copy, because the browser blocked access to the clipboard." };

/** Searchable tree with folders, multiple selection, drag and drop, and a context menu. */
export function TreeView(props: {
  label: string;
  tree: Tree;
  prefs: TreePrefs;
  setPrefs: (change: (current: TreePrefs) => TreePrefs) => void;
  /** Address of an item. Without it, clicking an item selects it. */
  hrefOf?: (id: string) => string;
  /** The item whose page is open. */
  activeId?: string;
  /** Whether an item is being changed on the server. */
  isPending?: (id: string) => boolean;
  /** Never changes. */
  actions?: TreeActions;
  /** For controls outside of the tree that do something with the selection. */
  onSelectionChange?: (nodes: readonly TreeNode[]) => void;
  /** Items were dropped in another folder. The order within folders is already taken care of. Without it, the items stay where they are. */
  onMove?: (drop: Drop) => void;
  /** Adds data for places outside the tree where the items can be dropped. Returns whether there was any. */
  onDragOut?: (ids: ReadonlySet<string>, transfer: DataTransfer) => boolean;
}) {
  const [query, setQuery] = createSignal("");
  const [menu, setMenu] = createSignal<{ readonly rowId?: string; readonly nodes: readonly TreeNode[] }>({ nodes: [] });
  const [isMenuOpen, setMenuOpen] = createSignal(false);
  const [focusedId, setFocusedId] = createSignal<string | undefined>();
  let container: HTMLElement | undefined;
  /** What was pressed last, which is what the context menu is for. */
  let pressed: EventTarget | null = null;
  const actions: TreeActions = untrack(() => props.actions) ?? {};

  const isSearching = () => query().trim() !== "";
  const closedIds = createMemo(() => new Set(isSearching() ? [] : props.prefs.collapsed));
  const isOpen = (id: string) => !closedIds().has(id);
  const rows = createMemo(() => rowsOf(searchTree(props.tree.roots, query(), props.label), isOpen));
  const visible = createMemo(() => rows().map((row) => row.node));

  const activeFolders = createMemo(() => new Set(props.activeId ? ancestorsOf(props.tree, props.activeId).map((node) => node.id) : []));
  const folders = createMemo(() => flatten(props.tree.roots).filter((node) => node.isGroup));
  const hasOpenFolder = createMemo(() => folders().some((node) => node.children.length > 0 && !props.prefs.collapsed.includes(node.id)));

  /** The tree is one tab stop: the row that had the focus last, otherwise the open item. The arrow keys do the rest. */
  const isVisible = (id?: string) => visible().some((node) => node.id === id);
  const tabStopId = createMemo(() => [focusedId(), props.activeId].find(isVisible) ?? visible()[0]?.id);

  /** Only the rows in view are rendered, and the tab stop, because the browser takes the focus away from a row that is removed. */
  const { scrollRef, first, end } = createRowsInView(() => rows().length);
  const shown = createMemo(() =>
    rows().flatMap((row, index) => ((index >= first() && index < end()) || row.node.id === tabStopId() ? [{ row, index }] : [])),
  );
  /** Open folders with contents in view. */
  const branches = createMemo(() =>
    rows().flatMap((row, index) => (row.contentCount > 0 && index < end() && index + row.contentCount >= first() ? [{ row, index }] : [])),
  );

  const selection = createTreeSelection(visible);
  const drag = createTreeDrag({
    tree: () => props.tree,
    isOpen,
    canDrop: () => !isSearching() && props.onMove !== undefined,
    onOpen: (id) => props.setPrefs((current) => withOpened(current, id)),
    onDrop: (drop) => {
      const { tree } = props;
      props.setPrefs((current) => withOpened(withDrop(current, tree, drop), drop.parentId));
      if (drop.movedIds.length > 0) props.onMove?.(drop);
    },
  });
  const isDragged = (id: string) => drag.draggedIds().size > 0 && isWithin(props.tree, id, drag.draggedIds());

  const toggleFolder = (id: string) => {
    if (!isSearching()) props.setPrefs((current) => ({ ...current, collapsed: [...toggled(new Set(current.collapsed), id)] }));
  };
  const toggleAll = () => {
    const collapsed = hasOpenFolder() ? folders().map((node) => node.id) : [];
    setQuery("");
    if (hasOpenFolder()) selection.clear();
    props.setPrefs((current) => ({ ...current, collapsed }));
  };
  const copy = async (nodes: readonly TreeNode[], field: CopiedField) => {
    const pathOf = (node: TreeNode) => `/${[props.label, ...ancestorsOf(props.tree, node.id).map((folder) => folder.name), node.name].join("/")}`;
    const lines = nodes.map((node) => (field === "path" ? pathOf(node) : field === "id" && node.showsKey ? (node.key ?? "") : node[field]));
    try {
      await navigator.clipboard.writeText(lines.join("\n")); // Without HTTPS there is no clipboard, which also ends up below.
    } catch {
      showToast(COPY_BLOCKED);
    }
  };
  /** The selection if the row is part of it, otherwise only the row. */
  const targetsOf = (rowId?: string) => {
    const ids = selection.selectedIds();
    return visible().filter((node) => (rowId === undefined || ids.has(rowId) ? ids.has(node.id) : node.id === rowId));
  };
  createEffect(
    () => targetsOf(),
    (nodes) => {
      props.onSelectionChange?.(nodes);
    },
  );
  /** A click on a folder only opens it, unless controls outside of the tree need the selection. */
  const selectOnly = (node: TreeNode) => selection.select(props.hrefOf || (node.isGroup && !props.onSelectionChange) ? [] : [node.id], node.id);
  const nodeAt = (target: EventTarget | null) => props.tree.byId.get(rowAt(target)?.dataset.treeRow ?? "");

  const handleClick = (e: MouseEvent) => {
    const node = nodeAt(e.target);
    if (!node) return selection.clear();
    if (selection.clickWithKeys(node.id, e)) return;
    selectOnly(node);
    if (node.isGroup) toggleFolder(node.id);
  };

  const openMenu = () => {
    const rowId = nodeAt(pressed)?.id;
    if (rowId === undefined) return setMenu({ nodes: [] });
    setMenu({ rowId, nodes: targetsOf(rowId) });
    if (!selection.selectedIds().has(rowId)) selection.select([], rowId);
  };

  const handleKey = (e: KeyboardEvent) => {
    const row = nodeAt(document.activeElement);
    const key = e.key.toLowerCase();
    const targets = targetsOf(row?.id);

    if (e.ctrlKey || e.metaKey) {
      if (key === "a")
        selection.select(
          visible().map((node) => node.id),
          null,
        );
      else if (key === "c" && targets.length > 0) void copy(targets, "name");
      else return;
    } else if (key === "f2" && actions.onEdit && targets.length === 1) {
      actions.onEdit(targets[0]);
    } else if (key === "delete" && actions.onDelete && targets.length > 0) {
      actions.onDelete(targets);
    } else if (key === "escape") {
      return selection.clear();
    } else if ((key === "enter" || key === " ") && row && !hrefOf(row)) {
      rowAt(document.activeElement)?.click(); // The browser already does this for links.
    } else if (row?.children.length && !isSearching() && key === (isOpen(row.id) ? "arrowleft" : "arrowright")) {
      toggleFolder(row.id);
    } else {
      const next = rowAfterKey(visible(), row?.id, e.key);
      if (!next) return;
      setFocusedId(next.id);
      flush(); // Renders the row if it was out of view.
      container?.querySelector<HTMLElement>(`[data-tree-row="${CSS.escape(next.id)}"]`)?.focus();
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
    setFocusedId(id); // Keeps the row when the tree scrolls, because the browser only reports the end of the drag to a row that exists.
    e.dataTransfer.setData("text/plain", [...ids].join());
    e.dataTransfer.effectAllowed = props.onDragOut?.(ids, e.dataTransfer) ? "copyMove" : "move";
  };

  const hrefOf = (node: TreeNode) => (node.isGroup ? undefined : props.hrefOf?.(node.id));
  const lookOf = ({ id }: TreeNode): RowLook => {
    const target = drag.target();
    return {
      isSelected: selection.selectedIds().has(id),
      isActive: Boolean(props.hrefOf) && props.activeId === id,
      isMenuOpen: isMenuOpen() && menu().rowId === id,
      leadsToActive: activeFolders().has(id),
      dropAt: target?.id === id ? target.position : null,
    };
  };

  const Row = (row: TreeRow & { readonly index: number }) => {
    const isPending = () => props.isPending?.(row.node.id) ?? false;
    const canDrag = () => !isPending() && ((props.onMove && !isSearching()) || (!row.node.isGroup && Boolean(props.onDragOut)));
    const look = () => lookOf(row.node);
    return (
      // Only a link when it has an address. The tree takes care of the keyboard.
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
        aria-current={look().isActive ? "page" : undefined}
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
      <SearchHeader label={`Search ${props.label.toLowerCase()}`} query={query()} onQueryChange={setQuery}>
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
            if (!nodeAt(e.target) && !actions.onCreate) e.preventDefault(); // Nothing to show.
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
                {/* A line beside the contents of an open folder, which shows how far the folder reaches. */}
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
                {/* By id, because every refresh makes new objects, and a row that is replaced loses the focus. */}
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
        <TreeMenu nodes={menu().nodes} actions={actions} onCopy={(nodes, field) => void copy(nodes, field)} />
      </ContextMenu>
    </>
  );
}

const rowAt = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement>("[data-tree-row]") : null);
