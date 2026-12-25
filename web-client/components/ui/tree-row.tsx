import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { FOCUS_RING } from "./styles";

/** How rows look in every tree: the sidebar, the assets panel and the folder picker. */

export const TREE_ROW = cn(
  "relative flex h-6.5 w-full cursor-pointer select-none items-center gap-2 rounded-[2px] pr-1.5 text-left text-[13px]",
  FOCUS_RING,
);

const INDENT = 23;

export const treeIndent = (depth: number, base = 6) => base + depth * INDENT;

/** The rows inside a folder, with a line that shows how far the folder reaches. `indent` is that of the folder. */
export function TreeBranch({ indent, children }: { indent: number; children: ReactNode }) {
  return (
    <div className="relative flex flex-col gap-px">
      <span aria-hidden="true" className="pointer-events-none absolute top-0 bottom-0 w-px bg-line-subtle" style={{ left: indent + 8 }} />
      {children}
    </div>
  );
}
