"use client";

import { ChevronRight, Folder } from "@carbon/icons-react";
import { useMemo } from "react";
import { TreeBranch, treeRowPadding } from "@/components/ui/tree-row";
import { cn } from "@/lib/cn";
import { ancestorsOf, indexTree, type FolderNode } from "@/lib/tree";
import { FOCUS_RING } from "@/lib/ui";

function FolderRows({
  nodes,
  openIds,
  selectedId,
  activeAncestors,
  onToggle,
  onSelect,
  depth = 0,
}: {
  nodes: readonly FolderNode[];
  openIds: ReadonlySet<string>;
  selectedId: string;
  activeAncestors: ReadonlySet<string>;
  onToggle: (id: string) => void;
  onSelect: (id: string) => void;
  depth?: number;
}) {
  const paddingLeft = treeRowPadding(depth, 4);
  const guideLeft = paddingLeft + 8;

  return nodes.map((node) => {
    const isOpen = openIds.has(node.id);
    const hasChildren = node.children.length > 0;
    const selected = selectedId === node.id;
    const hasSelected = activeAncestors.has(node.id);
    const highlighted = selected || hasSelected;

    return (
      <div key={node.id} className="flex flex-col gap-px">
        <div
          className={cn(
            "relative flex h-6.5 items-center gap-0.5 rounded-[2px] pr-1 text-[13px]",
            selected
              ? "bg-surface-active text-white"
              : hasSelected
                ? "text-white hover:bg-surface-hover"
                : "text-neutral-400 hover:bg-surface-hover hover:text-neutral-200",
          )}
          style={{ paddingLeft }}
        >
          {hasChildren ? (
            <button
              type="button"
              aria-expanded={isOpen}
              aria-label={`${isOpen ? "Collapse" : "Expand"} ${node.name}`}
              onClick={() => onToggle(node.id)}
              className={cn(
                "flex h-full w-4 shrink-0 cursor-pointer items-center justify-center",
                FOCUS_RING,
                highlighted
                  ? "text-white"
                  : "text-neutral-500 hover:text-neutral-200",
              )}
            >
              <ChevronRight
                size={16}
                className={cn("shrink-0", isOpen && "rotate-90")}
              />
            </button>
          ) : (
            <span aria-hidden="true" className="w-4 shrink-0" />
          )}

          <button
            type="button"
            onClick={() => onSelect(node.id)}
            aria-current={selected ? "true" : undefined}
            className={cn(
              "flex h-full min-w-0 flex-1 cursor-pointer select-none items-center gap-2 text-left",
              FOCUS_RING,
            )}
          >
            <Folder
              size={16}
              className={cn(
                "shrink-0",
                highlighted ? "text-white" : "text-neutral-400",
              )}
            />
            <span className="truncate">{node.name}</span>
          </button>
        </div>

        {hasChildren && isOpen && (
          <TreeBranch guideLeft={guideLeft}>
            <FolderRows
              nodes={node.children}
              openIds={openIds}
              selectedId={selectedId}
              activeAncestors={activeAncestors}
              onToggle={onToggle}
              onSelect={onSelect}
              depth={depth + 1}
            />
          </TreeBranch>
        )}
      </div>
    );
  });
}

export function FolderPicker({
  root,
  openIds,
  selectedId,
  onToggle,
  onSelect,
}: {
  root: FolderNode;
  openIds: ReadonlySet<string>;
  selectedId: string;
  onToggle: (id: string) => void;
  onSelect: (id: string) => void;
}) {
  const activeAncestors = useMemo(() => {
    const index = indexTree([root]);
    return new Set(ancestorsOf(index, selectedId).map((group) => group.id));
  }, [root, selectedId]);

  return (
    <FolderRows
      nodes={[root]}
      openIds={openIds}
      selectedId={selectedId}
      activeAncestors={activeAncestors}
      onToggle={onToggle}
      onSelect={onSelect}
    />
  );
}
