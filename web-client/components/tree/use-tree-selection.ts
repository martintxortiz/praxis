import { useMemo, useState, type MouseEvent } from "react";
import { toggled } from "@/lib/values";
import type { TreeNode } from "./tree";

const NOTHING: ReadonlySet<string> = new Set();

/** Which rows are selected. Shift selects from the last clicked row (`anchor`), Ctrl or Command adds and removes rows. */
export function useTreeSelection(visible: readonly TreeNode[]) {
  const [{ ids, anchor }, setSelection] = useState<{ ids: ReadonlySet<string>; anchor: string | null }>({ ids: NOTHING, anchor: null });
  /** Rows that were hidden by a search or a closed folder do not count. */
  const selectedIds = useMemo(() => new Set(visible.map((node) => node.id).filter((id) => ids.has(id))), [ids, visible]);

  const select = (newIds: Iterable<string>, newAnchor: string | null) => setSelection({ ids: new Set(newIds), anchor: newAnchor });

  /** Selects from the anchor, or from `start` when nothing was clicked yet, up to `id`. */
  const selectRange = (id: string, isAdding: boolean, startId?: string) => {
    const from = anchor ?? startId ?? id;
    const start = visible.findIndex((node) => node.id === from);
    const end = visible.findIndex((node) => node.id === id);
    if (start === -1 || end === -1) return select([id], id);
    const range = visible.slice(Math.min(start, end), Math.max(start, end) + 1).map((node) => node.id);
    select(isAdding ? [...ids, ...range] : range, from);
  };

  return {
    selectedIds,
    select,
    selectRange,
    clear: () => select([], null),
    /** Handles a click with Shift, Ctrl or Command. Returns false for a plain click. */
    clickWithKeys(id: string, e: MouseEvent): boolean {
      const isAdding = e.ctrlKey || e.metaKey;
      if (!isAdding && !e.shiftKey) return false;
      e.preventDefault();
      if (e.shiftKey) selectRange(id, isAdding);
      else select(toggled(ids, id), id);
      return true;
    },
  };
}
