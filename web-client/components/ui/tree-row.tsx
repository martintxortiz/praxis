import type { JSX } from "@solidjs/web";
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

/** How far the content of a row is from the left, in pixels. */
export const treeIndent = (depth: number, base = 6) => base + depth * INDENT;

/** The rows inside a folder, with a line that shows how far the folder reaches. `indent` is that of the folder. */
export const TreeBranch = (props: { indent: number; children: JSX.Element }) => (
  <div class="relative flex flex-col gap-px">
    <span aria-hidden="true" class="pointer-events-none absolute top-0 bottom-0 w-px bg-line-subtle" style={{ left: `${props.indent + 8}px` }} />
    {props.children}
  </div>
);
