import { useEffect, useEffectEvent, useRef, useState, type DragEvent } from "react";
import { ROOT, dropPosition, resolveDrop, type Drop, type DropTarget, type Tree, type TreeNode } from "./tree";

const OPEN_FOLDER_DELAY_MS = 500;
const NOTHING: ReadonlySet<string> = new Set();

/** Dragging rows to another place in the tree. */
export function useTreeDrag({
  tree,
  isOpen,
  canDrop,
  onOpen,
  onDrop,
}: {
  tree: Tree;
  isOpen: (id: string) => boolean;
  canDrop: boolean;
  onOpen: (id: string) => void;
  onDrop: (drop: Drop) => void;
}) {
  const [draggedIds, setDraggedIds] = useState(NOTHING);
  const [target, setTarget] = useState<DropTarget | null>(null);
  /** The browser can fire the first drag events before the new state is rendered. */
  const dragged = useRef(NOTHING);

  // Resting on a closed folder opens it.
  const openHovered = useEffectEvent(onOpen);
  const hoveredFolder = target?.position === "inside" && target.id !== ROOT && !isOpen(target.id) ? target.id : null;
  useEffect(() => {
    if (!hoveredFolder) return;
    const timer = setTimeout(() => openHovered(hoveredFolder), OPEN_FOLDER_DELAY_MS);
    return () => clearTimeout(timer);
  }, [hoveredFolder]);

  const end = () => {
    dragged.current = NOTHING;
    setDraggedIds(NOTHING);
    setTarget(null);
  };

  const dragOver = (e: DragEvent, next: DropTarget) => {
    if (!canDrop || dragged.current.size === 0) return;
    e.stopPropagation();
    const isAllowed = resolveDrop(tree, dragged.current, next) !== null;
    if (isAllowed) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
    }
    setTarget((current) => (!isAllowed ? null : current?.id === next.id && current.position === next.position ? current : next));
  };

  return {
    draggedIds,
    target,
    start(ids: ReadonlySet<string>) {
      dragged.current = ids;
      setDraggedIds(ids);
    },
    dragOverRow(e: DragEvent<HTMLElement>, node: TreeNode) {
      const { top, height } = e.currentTarget.getBoundingClientRect();
      dragOver(e, { id: node.id, position: dropPosition(node, isOpen(node.id), (e.clientY - top) / height) });
    },
    dragOverSpace: (e: DragEvent) => dragOver(e, { id: ROOT, position: "inside" }),
    leave(e: DragEvent) {
      if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) setTarget(null);
    },
    drop(e: DragEvent) {
      const drop = target && resolveDrop(tree, dragged.current, target);
      if (drop) {
        e.preventDefault();
        onDrop(drop);
      }
      end();
    },
    end,
  };
}
