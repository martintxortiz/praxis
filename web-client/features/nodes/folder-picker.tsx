"use client";

import { ChevronRight, Folder, Search } from "@carbon/icons-react";
import { useState, type KeyboardEvent } from "react";
import { flatten, rowAfterKey, searchTree, type TreeNode } from "@/components/tree/tree";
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

/** Searchable tree of folders. Like in a list of radio buttons, the arrow keys move the choice. */
export function FolderPicker({
  root,
  value,
  excludedIds,
  onChange,
}: {
  root: RootFolder;
  value: string;
  excludedIds?: readonly string[];
  onChange: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [closedIds, setClosedIds] = useState<ReadonlySet<string>>(new Set());
  const isSearching = query.trim() !== "";
  const found = searchTree(onlyFolders(root, excludedIds), query);
  const hasMatches = found.length > 0 || root.name.toLowerCase().includes(query.trim().toLowerCase());

  const isFolderOpen = (id: string) => isSearching || !closedIds.has(id);
  const toggle = (id: string) => !isSearching && setClosedIds(toggled(closedIds, id));
  const shownRoot: RootFolder = { ...root, children: found };
  const visible: readonly RootFolder[] = [shownRoot, ...(isFolderOpen(root.id) ? flatten(found, isFolderOpen) : [])];
  const tabStopId = visible.some((folder) => folder.id === value) ? value : root.id;

  const handleKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const id = e.target instanceof HTMLElement ? e.target.dataset.folder : undefined;
    const folder = visible.find((row) => row.id === id);
    if (!folder) return;
    if (e.key === "Enter" || e.key === " ") {
      onChange(folder.id);
    } else if (folder.children.length > 0 && !isSearching && e.key === (isFolderOpen(folder.id) ? "ArrowLeft" : "ArrowRight")) {
      toggle(folder.id);
    } else {
      const next = rowAfterKey(visible, id, e.key);
      if (!next) return;
      e.currentTarget.querySelector<HTMLElement>(`[data-folder="${CSS.escape(next.id)}"]`)?.focus();
      onChange(next.id);
    }
    e.preventDefault();
  };

  const renderFolder = (folder: RootFolder, depth: number, index = 0, count = 1) => {
    const isOpen = isFolderOpen(folder.id);
    const isSelected = folder.id === value;
    const isHighlighted = hasFolder(folder, value);
    const indent = treeIndent(depth, 4);
    return (
      <div key={folder.id} className="flex flex-col gap-px">
        <div
          data-folder={folder.id}
          role="treeitem"
          tabIndex={folder.id === tabStopId ? 0 : -1}
          aria-level={depth + 1}
          aria-posinset={index + 1}
          aria-setsize={count}
          aria-selected={isSelected}
          aria-expanded={folder.children.length > 0 ? isOpen : undefined}
          onClick={() => onChange(folder.id)}
          className={cn(
            TREE_ROW,
            isSelected
              ? "bg-surface-active text-white"
              : isHighlighted
                ? "text-white hover:bg-surface-hover"
                : "text-neutral-400 hover:bg-surface-hover hover:text-neutral-200",
          )}
          style={{ paddingLeft: indent }}
        >
          <span className="flex shrink-0 items-center gap-0.5">
            {folder.children.length > 0 ? (
              // For the mouse only, because the arrow keys do the same. The clickable area is 24px wide.
              <span
                aria-hidden="true"
                onClick={(e) => {
                  e.stopPropagation();
                  toggle(folder.id);
                }}
                className={cn(
                  "relative flex h-6.5 w-4 items-center before:absolute before:-inset-x-1 before:inset-y-0",
                  isHighlighted ? "text-white" : "text-neutral-500 hover:text-neutral-200",
                )}
              >
                <ChevronRight size={16} className={cn("shrink-0", isOpen && "rotate-90")} />
              </span>
            ) : (
              <span aria-hidden="true" className="w-4" />
            )}
            <Folder size={16} className={cn("shrink-0", isHighlighted ? "text-white" : "text-neutral-400")} />
          </span>
          <OverflowText>{folder.name}</OverflowText>
        </div>
        {isOpen && folder.children.length > 0 && (
          <TreeBranch indent={indent}>{folder.children.map((child, i) => renderFolder(child, depth + 1, i, folder.children.length))}</TreeBranch>
        )}
      </div>
    );
  };

  return (
    <div className="flex min-h-0 flex-col gap-2 self-stretch">
      <label className={cn(DIALOG_FIELD, INPUT_BOX, "shrink-0 cursor-text gap-2 px-2")}>
        <Search size={16} aria-hidden="true" className="shrink-0 text-neutral-400" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Escape" || !query) return;
            e.stopPropagation(); // Otherwise the dialog closes.
            setQuery("");
          }}
          placeholder="Search"
          aria-label="Search folders"
          className={BARE_INPUT}
        />
      </label>
      <ScrollArea className="rounded-[2px] bg-field p-1">
        {hasMatches ? (
          <div role="tree" aria-label="Save in" aria-required onKeyDown={handleKey}>
            {renderFolder(shownRoot, 0)}
          </div>
        ) : (
          <div role="status" className="p-1 text-neutral-400">
            No matches
          </div>
        )}
      </ScrollArea>
    </div>
  );
}

const onlyFolders = (folder: RootFolder, excludedIds?: readonly string[]): TreeNode[] =>
  foldersIn(folder, excludedIds).map((child) => ({ ...child, children: onlyFolders(child, excludedIds) }));
