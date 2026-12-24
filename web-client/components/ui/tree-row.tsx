"use client";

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

export function TreeBranch({
  guideLeft,
  children,
}: {
  guideLeft: number;
  children: ReactNode;
}) {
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
