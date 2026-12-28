import { createEffect, createSignal } from "solid-js";
import { ROOT, dropPosition, resolveDrop, type Drop, type DropTarget, type Tree, type TreeNode } from "./tree";

const OPEN_FOLDER_DELAY_MS = 500;
const NOTHING: ReadonlySet<string> = new Set();

/** Dragging rows to another place in the tree. */
export function createTreeDrag(options: {
  readonly tree: () => Tree;
  readonly isOpen: (id: string) => boolean;
  readonly canDrop: () => boolean;
  readonly onOpen: (id: string) => void;
  readonly onDrop: (drop: Drop) => void;
}) {
  const { tree, isOpen, canDrop, onOpen, onDrop } = options;
  const [draggedIds, setDraggedIds] = createSignal(NOTHING);
  const [target, setTarget] = createSignal<DropTarget | null>(null, {
    equals: (a, b) => a?.id === b?.id && a?.position === b?.position,
  });

  // Resting on a closed folder opens it.
  createEffect(
    () => {
      const over = target();
      return over?.position === "inside" && over.id !== ROOT && !isOpen(over.id) ? over.id : null;
    },
    (closedFolder) => {
      if (!closedFolder) return;
      const timer = setTimeout(() => onOpen(closedFolder), OPEN_FOLDER_DELAY_MS);
      return () => clearTimeout(timer);
    },
  );

  const end = () => {
    setDraggedIds(NOTHING);
    setTarget(null);
  };

  return {
    draggedIds,
    target,
    start: (ids: ReadonlySet<string>) => void setDraggedIds(ids),
    /** The pointer is over this row, or over the empty space below the tree. */
    over(e: DragEvent, row?: { readonly node: TreeNode; readonly element: Element }) {
      if (!canDrop() || draggedIds().size === 0) return;
      let next: DropTarget = { id: ROOT, position: "inside" };
      if (row) {
        const { top, height } = row.element.getBoundingClientRect();
        next = { id: row.node.id, position: dropPosition(row.node, isOpen(row.node.id), (e.clientY - top) / height) };
      }
      const isAllowed = resolveDrop(tree(), draggedIds(), next) !== null;
      if (isAllowed) {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
      }
      setTarget(isAllowed ? next : null);
    },
    leave: () => void setTarget(null),
    drop(e: DragEvent) {
      const over = target();
      const drop = over && resolveDrop(tree(), draggedIds(), over);
      if (drop) {
        e.preventDefault();
        onDrop(drop);
      }
      end();
    },
    end,
  };
}
