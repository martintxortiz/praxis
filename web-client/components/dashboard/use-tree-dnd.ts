"use client";

import { useEffect, useEffectEvent, useMemo, useRef, useState, type DragEvent, type RefObject } from "react";
import {
  computeDropPosition,
  resolveDraggedIds,
  resolveDrop,
  sameDropTarget,
  type DropTarget,
  type ResolvedDrop,
  type TreeIndex,
  type TreeNode,
  type TreePrefs,
} from "@/lib/tree";

export function useTreeDnd({
  baseIndex,
  currentIndex,
  prefs,
  isGroupOpen,
  disabled,
  localReparent,
  treeRef,
  onCommitDrop,
  onExpandGroup,
  onPopulateDragData,
}: {
  baseIndex?: TreeIndex;
  currentIndex: TreeIndex;
  prefs: TreePrefs;
  isGroupOpen: (id: string) => boolean;
  disabled: boolean;
  localReparent?: boolean;
  treeRef: RefObject<HTMLDivElement | null>;
  onCommitDrop: (drop: ResolvedDrop) => void;
  onExpandGroup: (id: string) => void;
  onPopulateDragData?: (ids: readonly string[], e: DragEvent<HTMLElement>) => boolean;
}) {
  const [draggedIds, setDraggedIds] = useState<string[]>([]);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const draggedIdsRef = useRef<string[]>([]);
  const dropTargetRef = useRef<DropTarget | null>(null);
  const expandHovered = useEffectEvent((id: string) => onExpandGroup(id));

  const draggedSet = useMemo(() => new Set(draggedIds), [draggedIds]);

  const updateDropTarget = (next: DropTarget | null) => {
    if (sameDropTarget(dropTargetRef.current, next)) return;
    dropTargetRef.current = next;
    setDropTarget(next);
  };

  const clearDrag = () => {
    draggedIdsRef.current = [];
    setDraggedIds([]);
    updateDropTarget(null);
  };

  const hoveredClosedGroupId =
    !disabled &&
    dropTarget?.kind === "node" &&
    dropTarget.position === "inside" &&
    !isGroupOpen(dropTarget.id)
      ? dropTarget.id
      : null;

  useEffect(() => {
    if (!hoveredClosedGroupId) return;
    const timer = window.setTimeout(() => expandHovered(hoveredClosedGroupId), 500);
    return () => window.clearTimeout(timer);
  }, [hoveredClosedGroupId]);

  const acceptCandidate = (candidate: DropTarget, e: DragEvent) => {
    if (resolveDrop(currentIndex, prefs, draggedIdsRef.current, candidate)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      updateDropTarget(candidate);
    } else {
      updateDropTarget(null);
    }
  };

  const handleNodeDragStart = (id: string, selectedIds: ReadonlySet<string>, e: DragEvent<HTMLElement>) => {
    const ids = resolveDraggedIds(currentIndex, id, selectedIds);
    draggedIdsRef.current = ids;
    setDraggedIds(ids);
    const hasExternalData = onPopulateDragData?.(ids, e) ?? false;
    e.dataTransfer.effectAllowed = hasExternalData ? "copyMove" : "move";
    e.dataTransfer.setData("text/plain", ids.join(","));
  };

  const handleNodeDragOver = (node: TreeNode, e: DragEvent<HTMLElement>) => {
    if (draggedIdsRef.current.length === 0 || disabled) return;
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const position = computeDropPosition(node, isGroupOpen(node.id), (e.clientY - rect.top) / rect.height);
    acceptCandidate({ kind: "node", id: node.id, position }, e);
  };

  const handleRootDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (draggedIdsRef.current.length === 0 || disabled) return;
    if (e.target instanceof Element && e.target.closest("[data-tree-row]")) return;
    acceptCandidate({ kind: "root" }, e);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (!(e.relatedTarget instanceof Node) || !treeRef.current?.contains(e.relatedTarget)) {
      updateDropTarget(null);
    }
  };

  const handleDrop = (e: DragEvent) => {
    const dragging = draggedIdsRef.current;
    const target = dropTargetRef.current;
    if (dragging.length === 0 || !target) {
      clearDrag();
      return;
    }

    e.preventDefault();
    e.stopPropagation();

    const resolved = resolveDrop(currentIndex, prefs, dragging, target, { baseIndex, localReparent });
    if (resolved) {
      onCommitDrop(resolved);
      if (target.kind === "node" && target.position === "inside") onExpandGroup(target.id);
    }
    clearDrag();
  };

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
