"use client";

import {
  useCallback,
  useMemo,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type RefObject,
} from "react";
import {
  ancestorsOf,
  isGroup,
  type TreeIndex,
  type TreeNode,
} from "@/lib/tree";
import type { CopyField, TreeMenuEntry } from "./tree-context-menu";

export function useTreeSelection({
  index,
  visibleIds,
  openIds,
  treeRef,
  onToggleGroup,
  onCopy,
  onRename,
}: {
  index: TreeIndex;
  visibleIds: readonly string[];
  openIds: ReadonlySet<string>;
  treeRef: RefObject<HTMLDivElement | null>;
  onToggleGroup: (id: string) => void;
  onCopy: (entries: readonly TreeMenuEntry[], field: CopyField) => void;
  onRename?: (node: TreeNode) => void;
}) {
  const [rawSelectedIds, setRawSelectedIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [anchorId, setAnchorId] = useState<string | null>(null);

  // Intersect with visible rows so actions never act on filtered-out or collapsed items.
  const selectedIds = useMemo(() => {
    if (rawSelectedIds.size === 0) return rawSelectedIds;
    const visibleSet = new Set(visibleIds);
    const next = new Set<string>();
    for (const id of rawSelectedIds) {
      if (visibleSet.has(id)) next.add(id);
    }
    return next;
  }, [rawSelectedIds, visibleIds]);

  const clearSelection = useCallback(() => {
    setRawSelectedIds(new Set());
    setAnchorId(null);
  }, []);

  const toEntries = useCallback(
    (ids: readonly string[]): TreeMenuEntry[] =>
      ids.flatMap((id) => {
        const node = index.nodes.get(id);
        return node ? [{ node, ancestors: ancestorsOf(index, id) }] : [];
      }),
    [index],
  );

  const resolveTargets = useCallback(
    (rowId?: string): TreeMenuEntry[] => {
      const ids =
        selectedIds.size > 0 && (!rowId || selectedIds.has(rowId))
          ? visibleIds.filter((id) => selectedIds.has(id))
          : rowId
            ? [rowId]
            : [];
      return toEntries(ids);
    },
    [selectedIds, visibleIds, toEntries],
  );

  const selectRange = useCallback(
    (targetId: string, additive: boolean) => {
      const anchorIdx = anchorId ? visibleIds.indexOf(anchorId) : -1;
      const targetIdx = visibleIds.indexOf(targetId);

      if (anchorIdx === -1 || targetIdx === -1) {
        setRawSelectedIds(new Set([targetId]));
        setAnchorId(targetId);
        return;
      }

      const [start, end] =
        anchorIdx < targetIdx ? [anchorIdx, targetIdx] : [targetIdx, anchorIdx];
      const range = visibleIds.slice(start, end + 1);
      setRawSelectedIds((prev) =>
        additive ? new Set([...prev, ...range]) : new Set(range),
      );
    },
    [anchorId, visibleIds],
  );

  const handleRowClick = useCallback(
    (
      node: TreeNode,
      e: MouseEvent<HTMLElement>,
      onSingleClick?: (node: TreeNode) => void,
    ) => {
      const isToggle = e.ctrlKey || e.metaKey;

      if (e.shiftKey) {
        e.preventDefault();
        selectRange(node.id, isToggle);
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

      if (rawSelectedIds.size > 0) setRawSelectedIds(new Set());
      setAnchorId(node.id);
      onSingleClick?.(node);
    },
    [rawSelectedIds.size, selectRange],
  );

  const selectForContextMenu = useCallback(
    (rowId: string): TreeMenuEntry[] => {
      if (selectedIds.has(rowId)) {
        return toEntries(visibleIds.filter((id) => selectedIds.has(id)));
      }
      if (rawSelectedIds.size > 0) setRawSelectedIds(new Set());
      setAnchorId(rowId);
      return toEntries([rowId]);
    },
    [selectedIds, rawSelectedIds.size, visibleIds, toEntries],
  );

  const handleKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      if (!(e.target instanceof Node) || !treeRef.current?.contains(e.target)) {
        return;
      }

      const focusedRowId =
        document.activeElement instanceof HTMLElement
          ? document.activeElement.dataset.treeRow
          : undefined;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c") {
        const entries = resolveTargets(focusedRowId);
        if (entries.length > 0) {
          e.preventDefault();
          onCopy(entries, "name");
        }
        return;
      }

      if (e.key === "F2" && onRename) {
        const entries = resolveTargets(focusedRowId);
        if (entries.length === 1) {
          e.preventDefault();
          onRename(entries[0].node);
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") {
        e.preventDefault();
        setRawSelectedIds(new Set(visibleIds));
        return;
      }

      if (e.key === "Escape") {
        clearSelection();
        return;
      }

      if (
        (e.key === "ArrowRight" || e.key === "ArrowLeft") &&
        focusedRowId
      ) {
        const node = index.nodes.get(focusedRowId);
        if (isGroup(node) && node.children.length > 0) {
          const isOpen = openIds.has(node.id);
          if (
            (e.key === "ArrowRight" && !isOpen) ||
            (e.key === "ArrowLeft" && isOpen)
          ) {
            e.preventDefault();
            onToggleGroup(node.id);
          }
        }
        return;
      }

      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        if (visibleIds.length === 0) return;
        e.preventDefault();

        const currentIdx = focusedRowId ? visibleIds.indexOf(focusedRowId) : -1;
        const delta = e.key === "ArrowDown" ? 1 : -1;
        const nextIdx =
          currentIdx === -1
            ? delta > 0
              ? 0
              : visibleIds.length - 1
            : Math.max(0, Math.min(visibleIds.length - 1, currentIdx + delta));
        const nextId = visibleIds[nextIdx];

        treeRef.current
          ?.querySelector<HTMLElement>(
            `[data-tree-row="${CSS.escape(nextId)}"]`,
          )
          ?.focus();

        if (e.shiftKey) {
          if (!anchorId && focusedRowId) {
            setAnchorId(focusedRowId);
            setRawSelectedIds(new Set([focusedRowId, nextId]));
          } else {
            selectRange(nextId, false);
          }
        } else {
          if (rawSelectedIds.size > 0) setRawSelectedIds(new Set());
          setAnchorId(nextId);
        }
      }
    },
    [
      anchorId,
      clearSelection,
      index.nodes,
      onCopy,
      onRename,
      onToggleGroup,
      openIds,
      rawSelectedIds.size,
      resolveTargets,
      selectRange,
      treeRef,
      visibleIds,
    ],
  );

  return {
    selectedIds,
    clearSelection,
    handleRowClick,
    selectForContextMenu,
    handleKeyDown,
  };
}
