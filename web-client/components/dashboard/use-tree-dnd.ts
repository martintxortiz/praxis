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
  canDropNodes,
  isGroup,
  moveTreeNodes,
  type DropPosition,
  type DropTarget,
  type TreeIndex,
  type TreeLayout,
  type TreeNode,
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
  layout,
  openIds,
  disabled,
  treeRef,
  onLayoutChange,
  onExpandGroup,
}: {
  baseIndex: TreeIndex;
  currentIndex: TreeIndex;
  layout: TreeLayout;
  openIds: ReadonlySet<string>;
  disabled: boolean;
  treeRef: RefObject<HTMLDivElement | null>;
  onLayoutChange: (next: TreeLayout) => void;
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

  const handleNodeDragOver = useCallback(
    (node: TreeNode, e: DragEvent<HTMLElement>) => {
      const dragging = draggedIdsRef.current;
      if (dragging.length === 0 || disabled) return;

      e.stopPropagation();
      const rect = e.currentTarget.getBoundingClientRect();
      const ratio = (e.clientY - rect.top) / rect.height;

      // Never show an "after" line under an open folder's header—it visually sits above the first child.
      let position: DropPosition;
      if (isGroup(node)) {
        const isExpandedWithChildren =
          openIds.has(node.id) && node.children.length > 0;
        if (ratio < 0.25) position = "before";
        else if (!isExpandedWithChildren && ratio > 0.75) position = "after";
        else position = "inside";
      } else {
        position = ratio < 0.5 ? "before" : "after";
      }

      const candidate: DropTarget = { kind: "node", id: node.id, position };
      if (canDropNodes(currentIndex, dragging, candidate)) {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        updateDropTarget(candidate);
      } else {
        updateDropTarget(null);
      }
    },
    [currentIndex, disabled, openIds, updateDropTarget],
  );

  const handleRootDragOver = useCallback(
    (e: DragEvent<HTMLDivElement>) => {
      const dragging = draggedIdsRef.current;
      if (dragging.length === 0 || disabled) return;
      if (e.target instanceof Element && e.target.closest("[data-tree-row]")) {
        return;
      }

      const candidate: DropTarget = { kind: "root" };
      if (canDropNodes(currentIndex, dragging, candidate)) {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        updateDropTarget(candidate);
      } else {
        updateDropTarget(null);
      }
    },
    [currentIndex, disabled, updateDropTarget],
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

      const nextLayout = moveTreeNodes(
        baseIndex,
        currentIndex,
        layout,
        dragging,
        target,
      );
      if (nextLayout) {
        onLayoutChange(nextLayout);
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
      layout,
      onExpandGroup,
      onLayoutChange,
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
