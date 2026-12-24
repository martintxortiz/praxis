"use client";

import { useMemo, useState, type KeyboardEvent, type MouseEvent, type RefObject } from "react";
import {
  isGroup,
  resolveSelectionTargets,
  selectTreeRange,
  stepVisibleId,
  toTreeEntries,
  type CopyField,
  type TreeEntry,
  type TreeIndex,
  type TreeNode,
} from "@/lib/tree";

export function useTreeSelection({
  index,
  visibleIds,
  isGroupOpen,
  treeRef,
  selectLeafOnClick = false,
  onToggleGroup,
  onCopy,
  onEdit,
}: {
  index: TreeIndex;
  visibleIds: readonly string[];
  isGroupOpen: (id: string) => boolean;
  treeRef: RefObject<HTMLDivElement | null>;
  selectLeafOnClick?: boolean;
  onToggleGroup: (id: string) => void;
  onCopy: (entries: readonly TreeEntry[], field: CopyField) => void;
  onEdit?: (node: TreeNode) => void;
}) {
  const [rawSelectedIds, setRawSelectedIds] = useState<Set<string>>(() => new Set());
  const [anchorId, setAnchorId] = useState<string | null>(null);

  const selectedIds = useMemo(() => {
    if (rawSelectedIds.size === 0) return rawSelectedIds;
    const visible = new Set(visibleIds);
    return new Set([...rawSelectedIds].filter((id) => visible.has(id)));
  }, [rawSelectedIds, visibleIds]);

  const clearSelection = () => {
    setRawSelectedIds(new Set());
    setAnchorId(null);
  };

  const applyRange = (targetId: string, additive: boolean) => {
    const { selected, nextAnchor } = selectTreeRange(
      visibleIds,
      anchorId,
      targetId,
      rawSelectedIds,
      additive,
    );
    setRawSelectedIds(selected);
    if (nextAnchor !== undefined) setAnchorId(nextAnchor);
  };

  const selectSingle = (id: string) => {
    setAnchorId(id);
    if (selectLeafOnClick && !isGroup(index.nodes.get(id))) {
      setRawSelectedIds(new Set([id]));
    } else if (rawSelectedIds.size > 0) {
      setRawSelectedIds(new Set());
    }
  };

  const handleRowClick = (
    node: TreeNode,
    e: MouseEvent<HTMLElement>,
    onSingleClick?: (node: TreeNode) => void,
  ) => {
    const isToggle = e.ctrlKey || e.metaKey;
    if (e.shiftKey) {
      e.preventDefault();
      applyRange(node.id, isToggle);
      return;
    }
    if (isToggle) {
      e.preventDefault();
      setRawSelectedIds((prev) => {
        const next = new Set(prev);
        if (next.has(node.id)) next.delete(node.id);
        else next.add(node.id);
        return next;
      });
      setAnchorId(node.id);
      return;
    }
    selectSingle(node.id);
    onSingleClick?.(node);
  };

  const selectForContextMenu = (rowId: string): TreeEntry[] => {
    if (selectedIds.has(rowId)) {
      return toTreeEntries(index, visibleIds.filter((id) => selectedIds.has(id)));
    }
    if (rawSelectedIds.size > 0) setRawSelectedIds(new Set());
    setAnchorId(rowId);
    return toTreeEntries(index, [rowId]);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!(e.target instanceof Node) || !treeRef.current?.contains(e.target)) return;

    const focusedRowId =
      document.activeElement instanceof HTMLElement ? document.activeElement.dataset.treeRow : undefined;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();

    if (mod && key === "c") {
      const entries = resolveSelectionTargets(index, visibleIds, selectedIds, focusedRowId);
      if (entries.length > 0) {
        e.preventDefault();
        onCopy(entries, "name");
      }
    } else if (e.key === "F2" && onEdit) {
      const entries = resolveSelectionTargets(index, visibleIds, selectedIds, focusedRowId);
      if (entries.length === 1) {
        e.preventDefault();
        onEdit(entries[0].node);
      }
    } else if (mod && key === "a") {
      e.preventDefault();
      setRawSelectedIds(new Set(visibleIds));
    } else if (e.key === "Escape") {
      clearSelection();
    } else if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && focusedRowId) {
      const node = index.nodes.get(focusedRowId);
      if (isGroup(node) && node.children.length > 0) {
        const open = isGroupOpen(node.id);
        if ((e.key === "ArrowRight" && !open) || (e.key === "ArrowLeft" && open)) {
          e.preventDefault();
          onToggleGroup(node.id);
        }
      }
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const nextId = stepVisibleId(visibleIds, focusedRowId, e.key === "ArrowDown" ? 1 : -1);
      if (!nextId) return;
      e.preventDefault();
      treeRef.current?.querySelector<HTMLElement>(`[data-tree-row="${CSS.escape(nextId)}"]`)?.focus();

      if (e.shiftKey) {
        if (!anchorId && focusedRowId) {
          setAnchorId(focusedRowId);
          setRawSelectedIds(new Set([focusedRowId, nextId]));
        } else {
          applyRange(nextId, false);
        }
      } else {
        selectSingle(nextId);
      }
    }
  };

  return { selectedIds, clearSelection, handleRowClick, selectForContextMenu, handleKeyDown };
}
