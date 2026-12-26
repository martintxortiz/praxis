import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { FOCUS_RING } from "./styles";

/** How rows look in every tree: the sidebar, the assets panel and the folder picker. */

export const TREE_ROW = cn(
  "relative flex h-6.5 w-full cursor-pointer select-none items-center gap-2 rounded-[2px] pr-1.5 text-left text-[13px]",
  FOCUS_RING,
);

/** Height of `TREE_ROW`, which is `h-6.5`. There is one pixel between rows. */
const ROW_REM = 1.625;
/** How far `count` rows reach, for rows that are placed one by one. */
export const rowsHeight = (count: number) => `calc(${count} * (${ROW_REM}rem + 1px))`;
/** The same for one row, in pixels. */
export const rowHeight = () => ROW_REM * parseFloat(getComputedStyle(document.documentElement).fontSize) + 1;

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
