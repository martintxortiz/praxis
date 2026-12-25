"use client";

import { Search } from "@carbon/icons-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { FOCUS_RING } from "@/lib/ui";

export const TREE_INDENT_STEP = 23;

export const TREE_ROW_CLASS = cn(
  "relative flex h-6.5 w-full cursor-pointer select-none items-center gap-2 rounded-[2px] pr-1.5 text-left text-[13px]",
  FOCUS_RING,
);

export function treeRowPadding(depth: number, basePadding = 6) {
  return basePadding + depth * TREE_INDENT_STEP;
}

export function TreeBranch({ guideLeft, children }: { guideLeft: number; children: ReactNode }) {
  return (
    <div className="relative flex flex-col gap-px">
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-0 bottom-0 w-px bg-line-subtle"
        style={{ left: guideLeft }}
      />
      {children}
    </div>
  );
}

export function PanelSearchHeader({
  query,
  onQueryChange,
  ariaLabel,
  actionsClassName,
  actions,
}: {
  query: string;
  onQueryChange: (next: string) => void;
  ariaLabel: string;
  actionsClassName?: string;
  actions: ReactNode;
}) {
  return (
    <div className="shrink-0 px-1 pt-1 pb-px">
      <div className="flex h-7 items-center justify-between gap-0.5 text-[13px] text-neutral-400">
        <label className="flex h-7 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-[2px] px-1.5 text-neutral-400 hover:bg-surface-hover hover:text-neutral-200 focus-within:cursor-text focus-within:bg-surface-hover focus-within:text-white">
          <Search size={16} aria-hidden="true" className="shrink-0" />
          <input
            type="text"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                onQueryChange("");
                e.currentTarget.blur();
              }
            }}
            placeholder="Search"
            aria-label={ariaLabel}
            className="w-full min-w-0 cursor-pointer truncate bg-transparent text-[13px] text-current placeholder:text-current placeholder:text-ellipsis focus:cursor-text focus:outline-none focus:placeholder:text-transparent"
          />
        </label>

        <div
          className={cn(
            "flex shrink-0 items-center gap-0.5 opacity-0 focus-within:opacity-100",
            actionsClassName,
          )}
        >
          {actions}
        </div>
      </div>
    </div>
  );
}
