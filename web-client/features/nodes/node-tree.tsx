import { createEffect, createMemo, createSignal, Show, untrack } from "solid-js";
import { ROOT, buildTree, topmost, type Drop, type TreeItem, type TreeNode } from "@/components/tree/tree";
import type { TreeActions } from "@/components/tree/tree-menu";
import { loadTreePrefs, saveTreePrefs, withOpened } from "@/components/tree/tree-prefs";
import { TreeView } from "@/components/tree/tree-view";
import { createDialog } from "@/components/ui/dialog";
import { LoadError } from "@/components/ui/load-error";
import { Loading } from "@/components/ui/loading";
import { showToast, type ToastOptions } from "@/components/ui/toast";
import { CommandDialog } from "@/features/channels/command-dialog";
import { channelDrag } from "@/features/channels/drag";
import { CONNECTION_LOST } from "@/lib/result";
import { currentPath, navigate } from "@/lib/router";
import { HOME, itemPath, parseItemPath } from "@/lib/routes";
import { ArchiveDialog } from "./archive-dialog";
import { archiveNodes, moveNodes } from "./actions";
import type { RootFolder } from "./folder-picker";
import { canSend, channelKey, isLeaf, planArchive, readbackKey, type DataType, type Node, type TreeName } from "./node";
import { NodeDialog, type NodeDialogTask } from "./node-dialog";
import { DATA_TYPE_LOOKS, NODE_TREES, NODE_TYPES } from "./node-trees";
import { isPending, loadedNodes, refreshNodes, whilePending } from "./nodes";

type Content =
  | { readonly kind: "node"; readonly task: NodeDialogTask }
  | { readonly kind: "archive"; readonly nodes: readonly TreeNode[] }
  | { readonly kind: "command"; readonly command: Node; readonly dataType: DataType };

type Move = Pick<Drop, "movedIds" | "parentId">;

export const notMovedToast = (what: string, error: string): ToastOptions => ({ type: "error", title: `Couldn’t move ${what}`, text: error });

/** One of the trees in the sidebar, with the dialogs that create, edit, send and archive its items. */
export function NodeTree(props: { treeName: TreeName }) {
  const treeName = untrack(() => props.treeName);
  const { tab, hasPages, isMono, itemName } = NODE_TREES[treeName];
  const activeId = createMemo(() => {
    const path = parseItemPath(currentPath());
    return path?.tab === tab ? path.id : undefined;
  });
  const [prefs, setPrefs] = createSignal(loadTreePrefs(tab));
  createEffect(prefs, (current) => saveTreePrefs(tab, current));
  const [dialog, open] = createDialog<Content>();

  /** Moves that the server has not confirmed. They show at once, and a move that fails goes back by itself. */
  const [moves, setMoves] = createSignal<readonly Move[]>([]);
  const nodes = createMemo((): readonly Node[] | null | undefined => {
    const loaded: readonly Node[] | null | undefined = loadedNodes(treeName);
    if (!loaded || moves().length === 0) return loaded;
    return loaded.map((node) => {
      const move = moves().findLast(({ movedIds }) => movedIds.includes(node.id));
      return move ? { ...node, parentId: move.parentId } : node;
    });
  });
  const root = createMemo(() => nodes()?.find((node) => node.type === "ROOT"));

  // The tree component knows nothing about nodes, so each one becomes a `TreeItem`.
  const tree = createMemo(() => {
    const rootId = root()?.id;
    const items = (nodes() ?? []).flatMap((node): TreeItem[] => {
      if (node.type === "ROOT" || !node.parentId) return [];
      const { id, name, key } = node;
      const parentId = node.parentId === rootId ? ROOT : node.parentId;
      if (node.type === "GROUP") return [{ id, name, parentId, isGroup: true }];
      return [
        {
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
    return buildTree(items, prefs().order);
  });
  const rootFolder = createMemo((): RootFolder | undefined => {
    const node = root();
    return node && { id: node.id, name: node.name, children: tree().roots };
  });
  const nodeOf = ({ id }: TreeNode) => nodes()?.find((node) => node.id === id);

  const move = async ({ movedIds, parentId }: Drop) => {
    const newParentId = parentId === ROOT ? root()?.id : parentId;
    if (!newParentId) return;
    const what = (movedIds.length === 1 && tree().byId.get(movedIds[0])?.name) || `all ${movedIds.length} items`;
    const entry: Move = { movedIds, parentId: newParentId };
    setMoves((current) => [...current, entry]);
    const result = await moveNodes(movedIds, newParentId).catch(() => CONNECTION_LOST);
    setMoves((current) => current.filter((other) => other !== entry));
    if (!result.ok) showToast(notMovedToast(what, result.error));
  };

  /** Returns what went wrong, or null. Leaves the page when its item was archived. */
  const archive = async (targets: readonly TreeNode[], includesContents: boolean): Promise<string | null> => {
    const ids = targets.map((node) => node.id);
    const { archivedIds } = planArchive(nodes() ?? [], ids, includesContents);
    const result = await whilePending(archivedIds, () => archiveNodes(treeName, ids, includesContents).catch(() => CONNECTION_LOST));
    if (!result.ok) return result.error;
    const id = activeId();
    if (id && result.value.includes(id)) navigate(HOME, { replace: true });
    return null;
  };

  /** Lets channels be dropped on a workspace. Folders cannot be dropped there. */
  const dragOut = (ids: ReadonlySet<string>, transfer: DataTransfer) => {
    const channels = (nodes() ?? []).filter((node) => ids.has(node.id) && isLeaf(node)).map((node) => ({ key: channelKey(node), name: node.name }));
    if (channels.length === 0) return false;
    channelDrag.write(transfer, channels);
    return true;
  };

  const actions: TreeActions = {
    onCreate: (parentId) => open({ kind: "node", task: { parentId } }),
    onSend: (target) => {
      const command = nodeOf(target);
      if (command && canSend(command)) open({ kind: "command", command, dataType: command.dataType });
    },
    onEdit: (target) => open({ kind: "node", task: { edited: nodeOf(target) } }),
    onGroup: (targets) => {
      const grouped = topmost(tree(), new Set(targets.map((node) => node.id).filter((id) => !isPending(id))));
      if (grouped.length > 0) open({ kind: "node", task: { grouped, parentId: grouped[0].parentId } });
    },
    onArchive: (targets) => {
      const available = targets.filter((node) => !isPending(node.id));
      if (available.length > 0) open({ kind: "archive", nodes: available });
    },
  };

  const showSaved = (parentId: string, createdId?: string, grouped?: readonly TreeNode[]) =>
    setPrefs((previous) => {
      const opened = withOpened(previous, parentId);
      // The items keep the order they had.
      return grouped && createdId ? { ...opened, order: { ...opened.order, [createdId]: grouped.map((node) => node.id) } } : opened;
    });

  return (
    <Show
      when={nodes()}
      fallback={
        <Show when={nodes() === null} fallback={<Loading label={`Loading ${treeName.toLowerCase()}`} />}>
          <LoadError what={treeName.toLowerCase()} onRetry={refreshNodes} />
        </Show>
      }
    >
      <TreeView
        label={root()?.name ?? treeName}
        tree={tree()}
        prefs={prefs()}
        setPrefs={setPrefs}
        hrefOf={hasPages ? (id) => itemPath(tab, id) : undefined}
        activeId={activeId()}
        isPending={isPending}
        actions={actions}
        onMove={(drop) => void move(drop)}
        onDragOut={treeName === "Channels" ? dragOut : undefined}
      />
      <Show when={dialog()} keyed>
        {({ content, isOpen, close }) => {
          switch (content.kind) {
            case "node":
              return (
                <Show when={rootFolder()}>
                  {(folder) => (
                    <NodeDialog
                      isOpen={isOpen()}
                      onClose={close}
                      treeName={treeName}
                      root={folder()}
                      task={content.task}
                      onSaved={(parentId, createdId) => showSaved(parentId, createdId, content.task.grouped)}
                    />
                  )}
                </Show>
              );
            case "command":
              return (
                <CommandDialog
                  isOpen={isOpen()}
                  onClose={close}
                  commandKey={content.command.key}
                  dataType={content.dataType}
                  stateKey={readbackKey(nodes() ?? [], content.command)}
                />
              );
            case "archive":
              return <ArchiveDialog isOpen={isOpen()} onClose={close} itemName={itemName} nodes={content.nodes} onConfirm={archive} />;
          }
        }}
      </Show>
    </Show>
  );
}
