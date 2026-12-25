"use client";

import { ChevronRight, Folder, Search } from "@carbon/icons-react";
import { useState } from "react";
import { searchTree, type TreeNode } from "@/components/tree/tree";
import { ScrollArea } from "@/components/ui/scroll-area";
import { DIALOG_FIELD, FOCUS_RING } from "@/components/ui/styles";
import { TreeBranch, treeIndent } from "@/components/ui/tree-row";
import { cn } from "@/lib/cn";
import { toggled } from "@/lib/values";

/** The top folder. Unlike the others it is not a row in the sidebar. */
export interface RootFolder {
  readonly id: string;
  readonly name: string;
  readonly children: readonly TreeNode[];
}

/** The folder with this id, unless it is inside `excludedId`. */
export function hasFolder(folder: RootFolder, id: string, excludedId?: string): boolean {
  return folder.id === id || foldersIn(folder, excludedId).some((child) => hasFolder(child, id, excludedId));
}

/** A folder cannot be moved into itself, so the one being edited is left out. */
const foldersIn = (folder: RootFolder, excludedId?: string) => folder.children.filter((node) => node.isGroup && node.id !== excludedId);

/** Searchable list of folders. */
export function FolderPicker({
  root,
  value,
  excludedId,
  onChange,
}: {
  root: RootFolder;
  value: string;
  excludedId?: string;
  onChange: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [closedIds, setClosedIds] = useState<ReadonlySet<string>>(new Set());
  const isSearching = query.trim() !== "";
  const found = searchTree(onlyFolders(root, excludedId), query);
  const hasMatches = found.length > 0 || root.name.toLowerCase().includes(query.trim().toLowerCase());

  const renderFolder = (folder: RootFolder, depth: number) => {
    const isOpen = isSearching || !closedIds.has(folder.id);
    const isSelected = folder.id === value;
    const isHighlighted = hasFolder(folder, value);
    const indent = treeIndent(depth, 4);
    return (
      <div key={folder.id} className="flex flex-col gap-px">
        <div
          className={cn(
            "relative flex h-6.5 items-center gap-0.5 rounded-[2px] pr-1 text-[13px]",
            isSelected
              ? "bg-surface-active text-white"
              : isHighlighted
                ? "text-white hover:bg-surface-hover"
                : "text-neutral-400 hover:bg-surface-hover hover:text-neutral-200",
          )}
          style={{ paddingLeft: indent }}
        >
          {folder.children.length > 0 ? (
            <button
              type="button"
              aria-expanded={isOpen}
              aria-label={`${isOpen ? "Collapse" : "Expand"} ${folder.name}`}
              onClick={() => setClosedIds(toggled(closedIds, folder.id))}
              className={cn(
                "flex h-full w-4 shrink-0 cursor-pointer items-center justify-center",
                FOCUS_RING,
                isHighlighted ? "text-white" : "text-neutral-500 hover:text-neutral-200",
              )}
            >
              <ChevronRight size={16} className={cn("shrink-0", isOpen && "rotate-90")} />
            </button>
          ) : (
            <span aria-hidden="true" className="w-4 shrink-0" />
          )}
          <button
            type="button"
            onClick={() => onChange(folder.id)}
            aria-current={isSelected}
            className={cn("flex h-full min-w-0 flex-1 cursor-pointer select-none items-center gap-2 text-left", FOCUS_RING)}
          >
            <Folder size={16} className={cn("shrink-0", isHighlighted ? "text-white" : "text-neutral-400")} />
            <span className="truncate">{folder.name}</span>
          </button>
        </div>
        {isOpen && folder.children.length > 0 && (
          <TreeBranch indent={indent}>{folder.children.map((child) => renderFolder(child, depth + 1))}</TreeBranch>
        )}
      </div>
    );
  };

  return (
    <div className="flex min-h-0 flex-col gap-2 self-stretch">
      <label
        className={cn(
          DIALOG_FIELD,
          "flex h-7 shrink-0 cursor-text items-center gap-2 px-2 text-neutral-100 focus-within:outline-1 focus-within:outline-neutral-400",
        )}
      >
        <Search size={16} className="shrink-0 text-neutral-400" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Escape" || !query) return;
            e.stopPropagation(); // Otherwise the dialog closes.
            setQuery("");
          }}
          aria-label="Filter parent"
          className="w-full min-w-0 bg-transparent outline-none"
        />
      </label>
      <ScrollArea className="rounded-[2px] bg-field" contentClassName="p-1">
        {hasMatches ? (
          renderFolder({ ...root, children: found }, 0)
        ) : (
          <div role="status" className="p-1 text-neutral-400">
            No matches
          </div>
        )}
      </ScrollArea>
    </div>
  );
}

const onlyFolders = (folder: RootFolder, excludedId?: string): TreeNode[] =>
  foldersIn(folder, excludedId).map((child) => ({ ...child, children: onlyFolders(child, excludedId) }));
