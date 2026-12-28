import { useMemo, useOptimistic, useSyncExternalStore, useTransition } from "react";
import { ROOT, buildTree, topmost, type Drop, type TreeItem, type TreeNode } from "@/components/tree/tree";
import { withOpened } from "@/components/tree/tree-prefs";
import { TreeView } from "@/components/tree/tree-view";
import { useTreePrefs } from "@/components/tree/use-tree-prefs";
import { useDialog } from "@/components/ui/dialog";
import { LoadError } from "@/components/ui/load-error";
import { Loading } from "@/components/ui/loading";
import { showToast, type ToastOptions } from "@/components/ui/toast";
import { CommandDialog } from "@/features/channels/command-dialog";
import { channelDrag } from "@/features/channels/drag";
import { CONNECTION_LOST } from "@/lib/result";
import { currentPath, navigate, onNavigate } from "@/lib/router";
import { HOME, itemPath, parseItemPath } from "@/lib/routes";
import { ArchiveDialog } from "./archive-dialog";
import { archiveNodes, moveNodes } from "./actions";
import { canSend, channelKey, isLeaf, planArchive, readbackKey, type DataType, type Node, type TreeName } from "./node";
import { NodeDialog } from "./node-dialog";
import { DATA_TYPE_LOOKS, NODE_TREES, NODE_TYPES } from "./node-trees";
import { useNodesContext } from "./nodes-context";
import { refreshNodes } from "./refresh";

type OpenDialog =
  | { readonly kind: "node"; readonly edited?: Node; readonly grouped?: readonly TreeNode[]; readonly parentId?: string }
  | { readonly kind: "archive"; readonly nodes: readonly TreeNode[] }
  | { readonly kind: "command"; readonly command: Node; readonly dataType: DataType };

export const notMovedToast = (what: string, error: string): ToastOptions => ({ type: "error", title: `Couldn’t move ${what}`, text: error });

/** One of the trees in the sidebar, with the dialogs that create, edit, send and archive its items. */
export function NodeTree({ treeName }: { treeName: TreeName }) {
  const { trees, pendingIds, whilePending } = useNodesContext();
  const nodes: readonly Node[] | null | undefined = trees[treeName];
  const { tab, hasPages, isMono } = NODE_TREES[treeName];
  const activePath = parseItemPath(useSyncExternalStore(onNavigate, currentPath));
  const activeId = activePath?.tab === tab ? activePath.id : undefined;
  const [prefs, setPrefs] = useTreePrefs(tab);
  const { dialog, open, dialogProps } = useDialog<OpenDialog>();
  const [, startMove] = useTransition();
  /** Shows moved nodes in their new place until the server has answered. */
  const [current, moveInAdvance] = useOptimistic(
    nodes,
    (list, { movedIds, parentId }: Pick<Drop, "movedIds" | "parentId">) =>
      list && list.map((node) => (movedIds.includes(node.id) ? { ...node, parentId } : node)),
  );
  const root = current?.find((node) => node.type === "ROOT");

  // The tree component knows nothing about nodes, so each one becomes a `TreeItem`.
  const tree = useMemo(() => {
    const items = (current ?? []).flatMap((node): TreeItem[] => {
      if (node.type === "ROOT" || !node.parentId) return [];
      const { id, name, key } = node;
      const parentId = node.parentId === root?.id ? ROOT : node.parentId;
      return [
        node.type === "GROUP"
          ? { id, name, parentId, isGroup: true }
          : {
              id,
              name,
              key,
              parentId,
              isGroup: false,
              isMono,
              icon: NODE_TYPES[node.type].icon,
              detail: node.dataType ? DATA_TYPE_LOOKS[node.dataType] : undefined,
              canSend: canSend(node),
              showsKey: node.type === "DEVICE",
            },
      ];
    });
    return buildTree(items, prefs.order);
  }, [current, root?.id, prefs.order, isMono]);

  if (current === undefined) return <Loading label={`Loading ${treeName.toLowerCase()}`} />;
  if (!current) return <LoadError what={treeName.toLowerCase()} onRetry={refreshNodes} />;

  /** Moves items on screen first, and on the server after that. A failed move goes back by itself. */
  const move = ({ movedIds, parentId }: Drop) => {
    const newParentId = parentId === ROOT ? root?.id : parentId;
    if (!newParentId) return;
    startMove(async () => {
      moveInAdvance({ movedIds, parentId: newParentId });
      const result = await moveNodes(movedIds, newParentId).catch(() => CONNECTION_LOST);
      if (result.ok) return;
      const single = movedIds.length === 1 ? tree.byId.get(movedIds[0])?.name : undefined;
      showToast(notMovedToast(single ?? `all ${movedIds.length} items`, result.error));
    });
  };

  /** Returns what went wrong, or null. Leaves the page when its item was archived. */
  const archive = async (targets: readonly TreeNode[], includesContents: boolean): Promise<string | null> => {
    const ids = targets.map((node) => node.id);
    const { archivedIds } = planArchive(current, ids, includesContents);
    const result = await whilePending(archivedIds, () => archiveNodes(treeName, ids, includesContents).catch(() => CONNECTION_LOST));
    if (!result.ok) return result.error;
    if (activeId && result.value.includes(activeId)) navigate(HOME, { replace: true });
    return null;
  };

  /** Lets channels be dropped on a workspace. Folders cannot be dropped there. */
  const dragOut = (ids: ReadonlySet<string>, transfer: DataTransfer) => {
    const channels = current.filter((node) => ids.has(node.id) && isLeaf(node)).map((node) => ({ key: channelKey(node), name: node.name }));
    if (treeName !== "Channels" || channels.length === 0) return false;
    channelDrag.write(transfer, channels);
    return true;
  };

  return (
    <>
      <TreeView
        label={root?.name ?? treeName}
        tree={tree}
        prefs={prefs}
        setPrefs={setPrefs}
        hrefOf={hasPages ? (id) => itemPath(tab, id) : undefined}
        activeId={activeId}
        pendingIds={pendingIds}
        onMove={move}
        onDragOut={treeName === "Channels" ? dragOut : undefined}
        onCreate={(parentId) => open({ kind: "node", parentId })}
        onSend={({ id }) => {
          const command = current.find((node) => node.id === id);
          if (command && canSend(command)) open({ kind: "command", command, dataType: command.dataType });
        }}
        onEdit={({ id }) => open({ kind: "node", edited: current.find((node) => node.id === id) })}
        onGroup={(targets) => {
          const grouped = topmost(tree, new Set(targets.map((node) => node.id).filter((id) => !pendingIds.has(id))));
          if (grouped.length > 0) open({ kind: "node", grouped, parentId: grouped[0].parentId });
        }}
        onArchive={(targets) => {
          const available = targets.filter((node) => !pendingIds.has(node.id));
          if (available.length > 0) open({ kind: "archive", nodes: available });
        }}
      />
      {dialog?.content.kind === "node" && root && (
        <NodeDialog
          key={dialog.key}
          {...dialogProps}
          treeName={treeName}
          root={{ id: root.id, name: root.name, children: tree.roots }}
          edited={dialog.content.edited}
          grouped={dialog.content.grouped}
          parentId={dialog.content.parentId}
          onSaved={(parentId, createdId) => {
            const grouped = dialog.content.kind === "node" ? dialog.content.grouped : undefined;
            setPrefs((previous) => {
              const opened = withOpened(previous, parentId);
              // The items keep the order they had.
              return grouped && createdId ? { ...opened, order: { ...opened.order, [createdId]: grouped.map((node) => node.id) } } : opened;
            });
          }}
        />
      )}
      {dialog?.content.kind === "command" && (
        <CommandDialog
          key={dialog.key}
          {...dialogProps}
          commandKey={dialog.content.command.key}
          dataType={dialog.content.dataType}
          stateKey={readbackKey(current, dialog.content.command)}
        />
      )}
      {dialog?.content.kind === "archive" && (
        <ArchiveDialog key={dialog.key} {...dialogProps} itemName={NODE_TREES[treeName].itemName} nodes={dialog.content.nodes} onConfirm={archive} />
      )}
    </>
  );
}
