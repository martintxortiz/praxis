import { createMemo, createSignal, For, Show } from "solid-js";
import { flatten, rowAfterKey, searchTree, type TreeNode } from "@/components/tree/tree";
import { Icon } from "@/components/ui/icon";
import { ChevronRightIcon, FolderIcon, SearchIcon } from "@/components/ui/icons";
import { OverflowText } from "@/components/ui/overflow-text";
import { ScrollArea } from "@/components/ui/scroll-area";
import { BARE_INPUT, DIALOG_FIELD, INPUT_BOX } from "@/components/ui/styles";
import { TREE_ROW, TreeBranch, treeIndent } from "@/components/ui/tree-row";
import { cn } from "@/lib/cn";
import { toggled } from "@/lib/values";

/** The top folder. Unlike the others it is not a row in the sidebar. */
export interface RootFolder {
  readonly id: string;
  readonly name: string;
  readonly children: readonly TreeNode[];
}

/** The folder with this id, unless it is one of `excludedIds` or inside one. */
export function hasFolder(folder: RootFolder, id: string, excludedIds?: readonly string[]): boolean {
  return folder.id === id || foldersIn(folder, excludedIds).some((child) => hasFolder(child, id, excludedIds));
}

/** A folder cannot be moved into itself, so the ones being edited are left out. */
const foldersIn = (folder: RootFolder, excludedIds: readonly string[] = []) =>
  folder.children.filter((node) => node.isGroup && !excludedIds.includes(node.id));

const onlyFolders = (folder: RootFolder, excludedIds?: readonly string[]): TreeNode[] =>
  foldersIn(folder, excludedIds).map((child) => ({ ...child, children: onlyFolders(child, excludedIds) }));

/** Searchable tree of folders. Like in a list of radio buttons, the arrow keys move the choice. */
export function FolderPicker(props: { root: RootFolder; value: string; excludedIds?: readonly string[]; onChange: (id: string) => void }) {
  const [query, setQuery] = createSignal("");
  const [closedIds, setClosedIds] = createSignal<ReadonlySet<string>>(new Set());
  const isSearching = () => query().trim() !== "";
  const shownRoot = createMemo((): RootFolder => ({ ...props.root, children: searchTree(onlyFolders(props.root, props.excludedIds), query()) }));
  const hasMatches = () => shownRoot().children.length > 0 || props.root.name.toLowerCase().includes(query().trim().toLowerCase());

  const isFolderOpen = (id: string) => isSearching() || !closedIds().has(id);
  const toggle = (id: string) => {
    if (!isSearching()) setClosedIds((current) => toggled(current, id));
  };
  const visible = createMemo((): readonly RootFolder[] => [
    shownRoot(),
    ...(isFolderOpen(props.root.id) ? flatten(shownRoot().children, isFolderOpen) : []),
  ]);
  const tabStopId = createMemo(() => (visible().some((folder) => folder.id === props.value) ? props.value : props.root.id));

  const handleKey = (e: KeyboardEvent & { readonly currentTarget: Element }) => {
    const id = e.target instanceof HTMLElement ? e.target.dataset.folder : undefined;
    const folder = visible().find((row) => row.id === id);
    if (!folder) return;
    if (e.key === "Enter" || e.key === " ") {
      props.onChange(folder.id);
    } else if (folder.children.length > 0 && !isSearching() && e.key === (isFolderOpen(folder.id) ? "ArrowLeft" : "ArrowRight")) {
      toggle(folder.id);
    } else {
      const next = rowAfterKey(visible(), id, e.key);
      if (!next) return;
      e.currentTarget.querySelector<HTMLElement>(`[data-folder="${CSS.escape(next.id)}"]`)?.focus();
      props.onChange(next.id);
    }
    e.preventDefault();
  };

  const Folder = (row: { folder: RootFolder; depth: number; index: number; count: number }) => {
    const isOpen = () => isFolderOpen(row.folder.id);
    const isSelected = () => row.folder.id === props.value;
    const isHighlighted = () => hasFolder(row.folder, props.value);
    const hasChildren = () => row.folder.children.length > 0;
    const indent = () => treeIndent(row.depth, 4);
    return (
      <div class="flex flex-col gap-px">
        <div
          data-folder={row.folder.id}
          role="treeitem"
          tabindex={row.folder.id === tabStopId() ? 0 : -1}
          aria-level={row.depth + 1}
          aria-posinset={row.index + 1}
          aria-setsize={row.count}
          aria-selected={isSelected() ? "true" : "false"}
          aria-expanded={hasChildren() ? (isOpen() ? "true" : "false") : undefined}
          onClick={() => props.onChange(row.folder.id)}
          class={cn(
            TREE_ROW,
            isSelected()
              ? "bg-surface-active text-white"
              : isHighlighted()
                ? "text-white hover:bg-surface-hover"
                : "text-neutral-400 hover:bg-surface-hover hover:text-neutral-200",
          )}
          style={{ "padding-left": `${indent()}px` }}
        >
          <span class="flex shrink-0 items-center gap-0.5">
            <Show when={hasChildren()} fallback={<span aria-hidden="true" class="w-4" />}>
              {/* For the mouse only, because the arrow keys do the same. The clickable area is 24px wide. */}
              <span
                aria-hidden="true"
                onClick={(e) => {
                  e.stopPropagation();
                  toggle(row.folder.id);
                }}
                class={cn(
                  "relative flex h-6.5 w-4 items-center before:absolute before:-inset-x-1 before:inset-y-0",
                  isHighlighted() ? "text-white" : "text-neutral-500 hover:text-neutral-200",
                )}
              >
                <Icon icon={ChevronRightIcon} class={cn(isOpen() && "rotate-90")} />
              </span>
            </Show>
            <Icon icon={FolderIcon} class={isHighlighted() ? "text-white" : "text-neutral-400"} />
          </span>
          <OverflowText>{row.folder.name}</OverflowText>
        </div>
        <Show when={isOpen() && hasChildren()}>
          <TreeBranch indent={indent()}>
            <For each={row.folder.children} keyed={(child) => child.id}>
              {(child, index) => <Folder folder={child()} depth={row.depth + 1} index={index()} count={row.folder.children.length} />}
            </For>
          </TreeBranch>
        </Show>
      </div>
    );
  };

  return (
    <div class="flex min-h-0 flex-col gap-2 self-stretch">
      <label class={cn(DIALOG_FIELD, INPUT_BOX, "shrink-0 cursor-text gap-2 px-2")}>
        <Icon icon={SearchIcon} class="text-neutral-400" />
        <input
          type="text"
          value={query()}
          onInput={(e) => setQuery(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key !== "Escape" || !query()) return;
            e.stopPropagation(); // Otherwise the dialog closes.
            setQuery("");
          }}
          placeholder="Search"
          aria-label="Search folders"
          class={BARE_INPUT}
        />
      </label>
      <ScrollArea class="rounded-[2px] bg-field p-1">
        <Show
          when={hasMatches()}
          fallback={
            <div role="status" class="p-1 text-neutral-400">
              No matches
            </div>
          }
        >
          <div role="tree" aria-label="Save in" aria-required="true" onKeyDown={handleKey}>
            <Folder folder={shownRoot()} depth={0} index={0} count={1} />
          </div>
        </Show>
      </ScrollArea>
    </div>
  );
}
