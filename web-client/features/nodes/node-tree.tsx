"use client";

import { ErrorFilled, Renew } from "@carbon/icons-react";
import { usePathname, useRouter } from "next/navigation";
import { useMemo, useOptimistic, useState, useTransition } from "react";
import { ROOT, buildTree, topmost, type Drop, type TreeItem, type TreeNode } from "@/components/tree/tree";
import { withOpened, type TreePrefs } from "@/components/tree/tree-prefs";
import { TreeView } from "@/components/tree/tree-view";
import { useTreePrefs } from "@/components/tree/use-tree-prefs";
import { Loading } from "@/components/ui/loading";
import { BUTTON } from "@/components/ui/styles";
import { showToast } from "@/components/ui/toast";
import { CommandDialog } from "@/features/channels/command-dialog";
import { channelDrag } from "@/features/channels/drag";
import { cn } from "@/lib/cn";
import { HOME, itemPath, parseItemPath } from "@/lib/routes";
import { ArchiveDialog } from "./archive-dialog";
import { archiveNodes, moveNodes } from "./actions";
import { canSend, channelKey, isLeaf, planArchive, readbackKey, type Node, type TreeName } from "./node";
import { NodeDialog } from "./node-dialog";
import { DATA_TYPE_LOOKS, NODE_TREES, NODE_TYPES } from "./node-trees";
import { useNodesContext } from "./nodes-context";

/** Which dialog is open. It stays set while the dialog fades out, so that its text does not change. */
type OpenDialog =
  | { readonly kind: "node"; readonly edited?: Node; readonly grouped?: readonly TreeNode[]; readonly parentId?: string }
  | { readonly kind: "archive"; readonly nodes: readonly TreeNode[] }
  | { readonly kind: "command"; readonly command: Node };

export function NodeTree({ treeName, nodes, initialPrefs }: { treeName: TreeName; nodes: readonly Node[] | null; initialPrefs: TreePrefs }) {
  const { tab, hasPages, isMono } = NODE_TREES[treeName];
  const router = useRouter();
  const activePath = parseItemPath(usePathname());
  const activeId = activePath?.tab === tab ? activePath.id : undefined;
  const { pendingIds, whilePending } = useNodesContext();
  const [prefs, setPrefs] = useTreePrefs(tab, initialPrefs);
  const [dialog, setDialog] = useState<{ readonly content: OpenDialog; readonly isOpen: boolean; readonly key: number } | null>(null);
  const [, startMove] = useTransition();
  /** Shows moved nodes in their new place until the server has answered. */
  const [current, moveInAdvance] = useOptimistic(
    nodes,
    (list, { movedIds, parentId }: Pick<Drop, "movedIds" | "parentId">) =>
      list && list.map((node) => (movedIds.includes(node.id) ? { ...node, parentId } : node)),
  );
  const root = current?.find((node) => node.type === "ROOT");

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

  if (!current) return <LoadError treeName={treeName} />;

  const open = (content: OpenDialog) => setDialog((previous) => ({ content, isOpen: true, key: (previous?.key ?? 0) + 1 }));
  const dialogProps = {
    isOpen: dialog?.isOpen ?? false,
    onOpenChange: (isOpen: boolean) => setDialog((previous) => previous && { ...previous, isOpen }),
  };

  const move = ({ movedIds, parentId }: Drop) => {
    const newParentId = parentId === ROOT ? root?.id : parentId;
    if (!newParentId) return;
    startMove(async () => {
      moveInAdvance({ movedIds, parentId: newParentId });
      const result = await moveNodes(movedIds, newParentId).catch(() => CONNECTION_LOST);
      if (result.ok) return;
      const what = movedIds.length === 1 ? tree.byId.get(movedIds[0])?.name : `all ${movedIds.length} items`;
      showToast({ type: "error", text: `Couldn’t move ${what}. ${result.error}` });
    });
  };

  const archive = async (targets: readonly TreeNode[], includesContents: boolean): Promise<string | null> => {
    const ids = targets.map((node) => node.id);
    const { archivedIds } = planArchive(current, ids, includesContents);
    const result = await whilePending(archivedIds, () => archiveNodes(treeName, ids, includesContents).catch(() => CONNECTION_LOST));
    if (!result.ok) return result.error;
    if (activeId && result.value.includes(activeId)) router.replace(HOME);
    return null;
  };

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
          if (command) open({ kind: "command", command });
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
          stateKey={readbackKey(current, dialog.content.command)}
        />
      )}
      {dialog?.content.kind === "archive" && (
        <ArchiveDialog key={dialog.key} {...dialogProps} itemName={NODE_TREES[treeName].itemName} nodes={dialog.content.nodes} onConfirm={archive} />
      )}
    </>
  );
}

const CONNECTION_LOST = { ok: false, error: "Couldn’t reach the server." } as const;

function LoadError({ treeName }: { treeName: TreeName }) {
  const router = useRouter();
  const [isLoading, startLoading] = useTransition();
  if (isLoading) return <Loading label={`Loading ${treeName.toLowerCase()}`} />;
  return (
    <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-3 px-4 text-center">
      <div className="flex size-8 items-center justify-center rounded-[2px] bg-danger text-white">
        <ErrorFilled size={16} aria-hidden="true" />
      </div>
      <p className="text-[13px] font-medium text-neutral-200">Couldn’t load {treeName.toLowerCase()}</p>
      <button
        type="button"
        onClick={() => startLoading(() => router.refresh())}
        className={cn(BUTTON, "gap-1.5")}
      >
        <Renew size={16} aria-hidden="true" className="shrink-0" />
        Retry
      </button>
    </div>
  );
}
