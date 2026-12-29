import type { IconShape } from "../ui/icon.tsx";

export const ROOT = "__root__";

export interface TreeItem {
  readonly id: string;
  readonly parentId: string;
  readonly name: string;
  readonly key?: string;
  readonly isGroup: boolean;
  readonly icon?: IconShape;
  readonly detail?: { readonly icon: IconShape; readonly label: string };
  readonly isMono?: boolean;
  readonly showsKey?: boolean;
  readonly notes?: readonly string[];
  readonly canSend?: boolean;
}

export interface TreeNode extends TreeItem {
  readonly children: readonly TreeNode[];
  readonly isSearchAncestor?: boolean;
}

export interface Tree {
  readonly roots: readonly TreeNode[];
  readonly byId: ReadonlyMap<string, TreeNode>;
}

export type SiblingOrder = Readonly<Record<string, readonly string[]>>;

export function buildTree(items: readonly TreeItem[], order: SiblingOrder = {}): Tree {
  const byParent = Map.groupBy(items, (item) => item.parentId);
  const byId = new Map<string, TreeNode>();
  const buildChildren = (parentId: string): TreeNode[] => {
    const saved = order[parentId] ?? [];
    const place = new Map(saved.map((id, index) => [id, index]));
    const placeOf = ({ id }: TreeItem) => place.get(id) ?? saved.length;
    return (byParent.get(parentId) ?? [])
      .toSorted((a, b) => placeOf(a) - placeOf(b))
      .map((item) => {
        const node = { ...item, children: item.isGroup ? buildChildren(item.id) : [] };
        byId.set(node.id, node);
        return node;
      });
  };
  return { roots: buildChildren(ROOT), byId };
}

export function ancestorsOf(tree: Tree, id: string): TreeNode[] {
  const parent = tree.byId.get(tree.byId.get(id)?.parentId ?? ROOT);
  return parent ? [...ancestorsOf(tree, parent.id), parent] : [];
}

export function isWithin(tree: Tree, id: string, ids: ReadonlySet<string>): boolean {
  for (let current: string | undefined = id; current && current !== ROOT; current = tree.byId.get(current)?.parentId) {
    if (ids.has(current)) return true;
  }
  return false;
}

export const topmost = (tree: Tree, ids: ReadonlySet<string>): TreeNode[] =>
  flatten(tree.roots).filter((node) => ids.has(node.id) && !isWithin(tree, node.parentId, ids));

export const flatten = (nodes: readonly TreeNode[], isOpen: (id: string) => boolean = () => true): TreeNode[] =>
  nodes.flatMap((node) => [node, ...(isOpen(node.id) ? flatten(node.children, isOpen) : [])]);

export interface TreeRow {
  readonly node: TreeNode;
  readonly depth: number;
  readonly position: number;
  readonly siblingCount: number;
  readonly hasFolderBeside: boolean;
  readonly contentCount: number;
}

export function rowsOf(nodes: readonly TreeNode[], isOpen: (id: string) => boolean, depth = 0): TreeRow[] {
  const hasFolderBeside = nodes.some((node) => node.isGroup);
  return nodes.flatMap((node, index) => {
    const contents = isOpen(node.id) ? rowsOf(node.children, isOpen, depth + 1) : [];
    return [{ node, depth, position: index + 1, siblingCount: nodes.length, hasFolderBeside, contentCount: contents.length }, ...contents];
  });
}

export function searchTree(nodes: readonly TreeNode[], query: string, rootLabel = ""): readonly TreeNode[] {
  const text = query.trim().toLowerCase();
  if (!text) return nodes;
  const search = (list: readonly TreeNode[], parentPath: string): TreeNode[] =>
    list.flatMap((node) => {
      const names = [node.name, node.key ?? ""];
      const texts = text.includes("/") ? names.flatMap((name) => [name, `${parentPath}/${name}`]) : names;
      if (texts.some((candidate) => candidate.toLowerCase().includes(text))) return [node];
      const children = search(node.children, `${parentPath}/${node.name}`);
      // These folders give a result its path. Selecting them would include hidden siblings.
      return children.length > 0 ? [{ ...node, children, isSearchAncestor: true }] : [];
    });
  return search(nodes, rootLabel && `/${rootLabel}`);
}

export function rowAfterKey<T extends { readonly id: string; readonly children?: readonly { readonly id: string }[] }>(
  visible: readonly T[],
  id: string | undefined,
  key: string,
): T | undefined {
  const index = visible.findIndex((row) => row.id === id);
  const hasChild = (row: T | undefined, childId?: string) => row?.children?.some((child) => child.id === childId) ?? false;
  switch (key) {
    case "ArrowDown":
      return visible[Math.min(index + 1, visible.length - 1)];
    case "ArrowUp":
      return index === -1 ? visible.at(-1) : visible[Math.max(index - 1, 0)];
    case "Home":
      return visible[0];
    case "End":
      return visible.at(-1);
    case "ArrowRight":
      return hasChild(visible[index], visible[index + 1]?.id) ? visible[index + 1] : undefined;
    case "ArrowLeft":
      return visible.find((row) => hasChild(row, id));
  }
}

export interface DropTarget {
  readonly id: string;
  readonly position: "before" | "inside" | "after";
}

export interface Drop {
  readonly parentId: string;
  readonly siblingIds: readonly string[];
  readonly movedIds: readonly string[];
}

export function dropPosition(node: TreeNode, isOpen: boolean, ratio: number): DropTarget["position"] {
  if (!node.isGroup) return ratio < 0.5 ? "before" : "after";
  if (ratio < 0.25) return "before";
  const showsChildren = isOpen && node.children.length > 0;
  return ratio > 0.75 && !showsChildren ? "after" : "inside";
}

export function resolveDrop(tree: Tree, draggedIds: ReadonlySet<string>, { id, position }: DropTarget): Drop | null {
  const target = tree.byId.get(id);
  if ((!target && id !== ROOT) || isWithin(tree, id, draggedIds)) return null;
  const dragged = topmost(tree, draggedIds);
  if (dragged.length === 0) return null;

  const parentId = position === "inside" ? id : (target?.parentId ?? ROOT);
  const siblings = parentId === ROOT ? tree.roots : (tree.byId.get(parentId)?.children ?? []);
  const siblingIds = siblings.map((node) => node.id).filter((siblingId) => !draggedIds.has(siblingId));
  const targetIndex = siblingIds.indexOf(id);
  const index = position === "inside" ? siblingIds.length : position === "before" ? targetIndex : targetIndex + 1;
  siblingIds.splice(index, 0, ...dragged.map((node) => node.id));

  const movedIds = dragged.filter((node) => node.parentId !== parentId).map((node) => node.id);
  const isUnchanged = movedIds.length === 0 && siblingIds.every((siblingId, i) => siblingId === siblings[i].id);
  return isUnchanged ? null : { parentId, siblingIds, movedIds };
}
