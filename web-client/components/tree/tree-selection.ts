import { createMemo, createSignal } from "solid-js";
import { toggled } from "@/lib/values";
import type { TreeNode } from "./tree";

const NOTHING: { readonly ids: ReadonlySet<string>; readonly anchor: string | null } = { ids: new Set(), anchor: null };

/** Which rows are selected. Shift selects from the last clicked row (`anchor`), Ctrl or Command adds and removes rows. */
export function createTreeSelection(visible: () => readonly TreeNode[]) {
  const [selection, setSelection] = createSignal(NOTHING);
  /** Rows that were hidden by a search or a closed folder do not count. */
  const selectedIds = createMemo<ReadonlySet<string>>(() => {
    const { ids } = selection();
    return ids.size === 0 ? ids : new Set(visible().flatMap(({ id }) => (ids.has(id) ? [id] : [])));
  });

  const select = (ids: Iterable<string>, anchor: string | null) => void setSelection({ ids: new Set(ids), anchor });

  /** Selects from the anchor, or from `start` when nothing was clicked yet, up to `id`. */
  const selectRange = (id: string, isAdding: boolean, startId?: string) => {
    const { ids, anchor } = selection();
    const rows = visible().map((node) => node.id);
    const from = anchor ?? startId ?? id;
    const start = rows.indexOf(from);
    const end = rows.indexOf(id);
    if (start === -1 || end === -1) return select([id], id);
    const range = rows.slice(Math.min(start, end), Math.max(start, end) + 1);
    select(isAdding ? [...ids, ...range] : range, from);
  };

  return {
    selectedIds,
    select,
    selectRange,
    clear: () => void setSelection(NOTHING),
    /** Handles a click with Shift, Ctrl or Command. Returns false for a plain click. */
    clickWithKeys(id: string, e: MouseEvent): boolean {
      const isAdding = e.ctrlKey || e.metaKey;
      if (!isAdding && !e.shiftKey) return false;
      e.preventDefault();
      if (e.shiftKey) selectRange(id, isAdding);
      else select(toggled(selection().ids, id), id);
      return true;
    },
  };
}
