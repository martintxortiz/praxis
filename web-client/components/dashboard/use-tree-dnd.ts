"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type RefObject,
} from "react";
import {
  isGroup,
  resolveDrop,
  type DropPosition,
  type DropTarget,
  type ResolvedDrop,
  type TreeIndex,
  type TreeNode,
  type TreePrefs,
} from "@/lib/tree";

function sameDropTarget(a: DropTarget | null, b: DropTarget | null) {
  if (a === b) return true;
  if (!a || !b || a.kind !== b.kind) return false;
  return (
    a.kind === "root" ||
    (b.kind === "node" && a.id === b.id && a.position === b.position)
  );
}

export function useTreeDnd({
  baseIndex,
  currentIndex,
  prefs,
  openIds,
  disabled,
  localReparent,
  treeRef,
  onCommitDrop,
  onExpandGroup,
}: {
  baseIndex?: TreeIndex;
  currentIndex: TreeIndex;
  prefs: TreePrefs;
  openIds: ReadonlySet<string>;
  disabled: boolean;
  localReparent?: boolean;
  treeRef: RefObject<HTMLDivElement | null>;
  onCommitDrop: (drop: ResolvedDrop) => void;
  onExpandGroup: (id: string) => void;
}) {
  const [draggedIds, setDraggedIds] = useState<string[]>([]);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const draggedIdsRef = useRef<string[]>([]);
  const dropTargetRef = useRef<DropTarget | null>(null);

  const draggedSet = useMemo(() => new Set(draggedIds), [draggedIds]);

  const updateDropTarget = useCallback((next: DropTarget | null) => {
    if (sameDropTarget(dropTargetRef.current, next)) return;
    dropTargetRef.current = next;
    setDropTarget(next);
  }, []);

  const clearDrag = useCallback(() => {
    draggedIdsRef.current = [];
    setDraggedIds([]);
    updateDropTarget(null);
  }, [updateDropTarget]);

  const hoveredClosedGroupId =
    !disabled &&
    dropTarget?.kind === "node" &&
    dropTarget.position === "inside" &&
    !openIds.has(dropTarget.id)
      ? dropTarget.id
      : null;

  useEffect(() => {
    if (!hoveredClosedGroupId) return;
    const timer = window.setTimeout(() => {
      onExpandGroup(hoveredClosedGroupId);
    }, 500);
    return () => window.clearTimeout(timer);
  }, [hoveredClosedGroupId, onExpandGroup]);

  const handleNodeDragStart = useCallback(
    (
      id: string,
      selectedIds: ReadonlySet<string>,
      e: DragEvent<HTMLElement>,
    ) => {
      const ids = selectedIds.has(id) ? [...selectedIds] : [id];
      draggedIdsRef.current = ids;
      setDraggedIds(ids);
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", ids.join(","));
    },
    [],
  );

  const acceptCandidate = useCallback(
    (candidate: DropTarget, e: DragEvent) => {
      const dragging = draggedIdsRef.current;
      if (resolveDrop(currentIndex, prefs, dragging, candidate)) {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        updateDropTarget(candidate);
      } else {
        updateDropTarget(null);
      }
    },
    [currentIndex, prefs, updateDropTarget],
  );

  const handleNodeDragOver = useCallback(
    (node: TreeNode, e: DragEvent<HTMLElement>) => {
      if (draggedIdsRef.current.length === 0 || disabled) return;

      e.stopPropagation();
      const rect = e.currentTarget.getBoundingClientRect();
      const ratio = (e.clientY - rect.top) / rect.height;

      // Never show an "after" line under an open folder's header—it sits above its first child.
      let position: DropPosition;
      if (isGroup(node)) {
        const expandedWithChildren =
          openIds.has(node.id) && node.children.length > 0;
        if (ratio < 0.25) position = "before";
        else if (!expandedWithChildren && ratio > 0.75) position = "after";
        else position = "inside";
      } else {
        position = ratio < 0.5 ? "before" : "after";
      }

      acceptCandidate({ kind: "node", id: node.id, position }, e);
    },
    [acceptCandidate, disabled, openIds],
  );

  const handleRootDragOver = useCallback(
    (e: DragEvent<HTMLDivElement>) => {
      if (draggedIdsRef.current.length === 0 || disabled) return;
      if (e.target instanceof Element && e.target.closest("[data-tree-row]")) {
        return;
      }
      acceptCandidate({ kind: "root" }, e);
    },
    [acceptCandidate, disabled],
  );

  const handleDragLeave = useCallback(
    (e: DragEvent<HTMLDivElement>) => {
      if (
        !(e.relatedTarget instanceof Node) ||
        !treeRef.current?.contains(e.relatedTarget)
      ) {
        updateDropTarget(null);
      }
    },
    [treeRef, updateDropTarget],
  );

  const handleDrop = useCallback(
    (e: DragEvent) => {
      const dragging = draggedIdsRef.current;
      const target = dropTargetRef.current;
      if (dragging.length === 0 || !target) {
        clearDrag();
        return;
      }

      e.preventDefault();
      e.stopPropagation();

      const resolved = resolveDrop(currentIndex, prefs, dragging, target, {
        baseIndex,
        localReparent,
      });
      if (resolved) {
        onCommitDrop(resolved);
        if (target.kind === "node" && target.position === "inside") {
          onExpandGroup(target.id);
        }
      }
      clearDrag();
    },
    [
      baseIndex,
      clearDrag,
      currentIndex,
      localReparent,
      onCommitDrop,
      onExpandGroup,
      prefs,
    ],
  );

  return {
    draggedSet,
    dropTarget,
    handleNodeDragStart,
    handleNodeDragOver,
    handleRootDragOver,
    handleDragLeave,
    handleDrop,
    clearDrag,
  };
}
