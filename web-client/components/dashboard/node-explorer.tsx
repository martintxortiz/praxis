"use client";

import { ErrorFilled } from "@carbon/icons-react";
import { CircularDots } from "loading-dev";
import { usePathname, useRouter } from "next/navigation";
import {
  useCallback,
  useMemo,
  useOptimistic,
  useState,
  useTransition,
} from "react";
import { cn } from "@/lib/cn";
import { archiveNodes, moveNodes } from "@/lib/node-actions";
import {
  DASHBOARD_HOME,
  TAB_ROUTES,
  matchRouteId,
  type AnyCreatableNodeType,
  type ChannelNode,
  type EditableNode,
  type FlatNodeRow,
  type TreeKind,
  type WorkspaceNode,
} from "@/lib/nodes";
import {
  ROOT_ID,
  applyTreePrefs,
  indexTree,
  planArchiveNodes,
  pruneFolder,
  toFolderTree,
  type ResolvedDrop,
  type TreeNode,
  type TreePrefs,
} from "@/lib/tree";
import { FOCUS_RING } from "@/lib/ui";
import { ArchiveDialog } from "./archive-dialog";
import {
  CHANNEL_TYPE_OPTIONS,
  DEVICES_TREE,
  WORKSPACE_TYPE_OPTIONS,
  buildChannelTree,
  buildWorkspaceTree,
} from "./config";
import { useDashboard } from "./dashboard-provider";
import { NodeDialog } from "./node-dialog";
import { SidebarTree } from "./sidebar-tree";
import { useTreePrefs } from "@/lib/client-prefs";

export function SidebarLoading() {
  return (
    <div
      role="status"
      className="flex flex-1 items-center justify-center text-neutral-400"
    >
      <CircularDots size={16} />
    </div>
  );
}

function NodeTreeError({ label }: { label: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  if (pending) return <SidebarLoading />;

  return (
    <div
      role="alert"
      className="flex h-full flex-col items-center justify-center gap-2 p-2 text-[13px] text-neutral-400"
    >
      <div className="flex items-center justify-center gap-2 text-center text-danger">
        <ErrorFilled size={16} className="shrink-0" />
        Couldn’t load {label}.
      </div>

      <button
        type="button"
        className={cn(
          "flex h-7 cursor-pointer items-center rounded-[2px] px-2.5 text-neutral-200 hover:bg-surface-hover",
          FOCUS_RING,
        )}
        onClick={() => startTransition(() => router.refresh())}
      >
        Retry
      </button>
    </div>
  );
}

type ModalState =
  | { kind: "create"; parentId?: string }
  | { kind: "edit"; node: EditableNode }
  | { kind: "archive"; nodes: TreeNode[] };

const TREE_CONFIG = {
  Workspaces: {
    scope: "explorer",
    basePath: TAB_ROUTES.explorer,
    itemLabel: "workspace",
    errorLabel: "workspaces",
    createTitle: "Create new workspace",
    nodeTypes: WORKSPACE_TYPE_OPTIONS,
    supportsKey: false,
    linkLeaves: true,
    buildTree: (rows: readonly FlatNodeRow[]) =>
      buildWorkspaceTree(rows as readonly WorkspaceNode[]),
  },
  Channels: {
    scope: "channels",
    basePath: TAB_ROUTES.channels,
    itemLabel: "channel",
    errorLabel: "channels",
    createTitle: "Create new channel",
    nodeTypes: CHANNEL_TYPE_OPTIONS,
    supportsKey: true,
    linkLeaves: false,
    buildTree: (rows: readonly FlatNodeRow[]) =>
      buildChannelTree(rows as readonly ChannelNode[]),
  },
} as const;

export function NodeExplorer({
  treeKind,
  nodes,
  initialPrefs,
}: {
  treeKind: TreeKind;
  nodes: readonly FlatNodeRow[] | null;
  initialPrefs: TreePrefs;
}) {
  const config = TREE_CONFIG[treeKind];
  const pathname = usePathname();
  const router = useRouter();
  const { pendingNodeIds, addPendingNodes, removePendingNodes } = useDashboard();
  const [, startMoveTransition] = useTransition();

  const [optimisticNodes, applyOptimisticMove] = useOptimistic(
    nodes ?? [],
    (current, move: { ids: ReadonlySet<string>; parentId: string }) =>
      current.map((row) =>
        move.ids.has(row.id) ? { ...row, parent_id: move.parentId } : row,
      ),
  );

  const {
    prefs,
    collapsedIds,
    updatePrefs,
    setCollapsed,
    expandGroup,
    toggleGroup,
  } = useTreePrefs(config.scope, initialPrefs);

  const [modal, setModal] = useState<{
    open: boolean;
    session: number;
    state: ModalState | null;
  }>({ open: false, session: 0, state: null });

  const openModal = useCallback((state: ModalState) => {
    setModal((prev) => ({ open: true, session: prev.session + 1, state }));
  }, []);

  const setModalOpen = useCallback((open: boolean) => {
    setModal((prev) => ({ ...prev, open }));
  }, []);

  const built = useMemo(
    () => (nodes ? config.buildTree(optimisticNodes) : null),
    [nodes, config, optimisticNodes],
  );

  const orderedTree = useMemo(
    () => (built ? applyTreePrefs(built.tree, prefs) : []),
    [built, prefs],
  );

  const parentTree = useMemo(() => {
    if (!built?.rootId) return null;
    const full = {
      id: built.rootId,
      name: built.rootLabel,
      children: toFolderTree(orderedTree),
    };
    if (modal.state?.kind === "edit" && modal.state.node.type === "GROUP") {
      return pruneFolder(full, modal.state.node.id);
    }
    return full;
  }, [built, orderedTree, modal.state]);

  const rootId = built?.rootId ?? null;

  const handleCommitDrop = useCallback(
    (drop: ResolvedDrop) => {
      updatePrefs((prev) => ({ ...prev, order: drop.nextOrder }));

      if (drop.reparentedIds.length === 0 || !rootId) return;
      const targetParentId =
        drop.destParentId === ROOT_ID ? rootId : drop.destParentId;

      startMoveTransition(async () => {
        applyOptimisticMove({
          ids: new Set(drop.reparentedIds),
          parentId: targetParentId,
        });
        await moveNodes({
          ids: drop.reparentedIds,
          parent_id: targetParentId,
        });
      });
    },
    [applyOptimisticMove, rootId, updatePrefs],
  );

  const handleConfirmArchive = useCallback(
    async (selectedNodes: readonly TreeNode[], recursive: boolean) => {
      const ids = selectedNodes.map((n) => n.id);
      const planned = nodes
        ? planArchiveNodes(nodes, ids, recursive).archive
        : ids;
      const pendingIds = planned.length > 0 ? planned : ids;

      addPendingNodes(pendingIds);
      try {
        const result = await archiveNodes({ ids, recursive, tree: treeKind });
        if (!result.ok) return result.error;

        const activeId = matchRouteId(pathname, config.basePath);
        if (activeId && result.archivedIds.includes(activeId)) {
          router.replace(DASHBOARD_HOME);
        }
        return null;
      } catch {
        return "Couldn’t reach the Praxis API.";
      } finally {
        removePendingNodes(pendingIds);
      }
    },
    [
      addPendingNodes,
      config.basePath,
      nodes,
      pathname,
      removePendingNodes,
      router,
      treeKind,
    ],
  );

  if (!built) return <NodeTreeError label={config.errorLabel} />;

  const nodeDialogState =
    modal.state?.kind === "create" || modal.state?.kind === "edit"
      ? modal.state
      : null;
  const archiveNodesList =
    modal.state?.kind === "archive" ? modal.state.nodes : [];

  return (
    <>
      <SidebarTree
        rootLabel={built.rootLabel}
        basePath={config.basePath}
        orderedTree={orderedTree}
        prefs={prefs}
        collapsedIds={collapsedIds}
        linkLeaves={config.linkLeaves}
        pendingIds={pendingNodeIds}
        onToggleGroup={toggleGroup}
        onExpandGroup={expandGroup}
        onSetCollapsed={setCollapsed}
        onCommitDrop={handleCommitDrop}
        onCreate={(parentId) => openModal({ kind: "create", parentId })}
        onEdit={(treeNode) => {
          const row = optimisticNodes.find((n) => n.id === treeNode.id);
          if (!row || row.type === "ROOT") return;
          openModal({
            kind: "edit",
            node: {
              id: row.id,
              name: row.name,
              type: row.type as AnyCreatableNodeType,
              parent_id: row.parent_id,
              key: row.key,
              description: row.description,
            },
          });
        }}
        onArchive={(selectedNodes) => {
          const targets = selectedNodes.filter((n) => !pendingNodeIds.has(n.id));
          if (targets.length > 0) openModal({ kind: "archive", nodes: targets });
        }}
      />

      <NodeDialog
        open={modal.open && nodeDialogState !== null}
        session={modal.session}
        onOpenChange={setModalOpen}
        parentTree={parentTree}
        nodeTypes={config.nodeTypes}
        supportsKey={config.supportsKey}
        createTitle={config.createTitle}
        initialParentId={
          nodeDialogState?.kind === "create"
            ? nodeDialogState.parentId
            : undefined
        }
        editingNode={
          nodeDialogState?.kind === "edit" ? nodeDialogState.node : undefined
        }
        onSaved={(parentId) => {
          if (parentId !== built.rootId) expandGroup(parentId);
        }}
      />

      <ArchiveDialog
        open={modal.open && modal.state?.kind === "archive"}
        session={modal.session}
        nodes={archiveNodesList}
        itemLabel={config.itemLabel}
        onOpenChange={setModalOpen}
        onConfirm={(recursive) =>
          handleConfirmArchive(archiveNodesList, recursive)
        }
      />
    </>
  );
}

const EMPTY_TREE: readonly TreeNode[] = [];

export function StaticTree({
  tab,
  initialPrefs,
}: {
  tab: "runs" | "devices";
  initialPrefs: TreePrefs;
}) {
  const tree = tab === "devices" ? DEVICES_TREE : EMPTY_TREE;
  const rootLabel = tab === "devices" ? "Devices" : "Runs";
  const basePath = TAB_ROUTES[tab];

  const {
    prefs,
    collapsedIds,
    updatePrefs,
    setCollapsed,
    expandGroup,
    toggleGroup,
  } = useTreePrefs(tab, initialPrefs);

  const baseIndex = useMemo(() => indexTree(tree), [tree]);
  const orderedTree = useMemo(
    () => applyTreePrefs(tree, prefs, true),
    [tree, prefs],
  );

  const handleCommitDrop = useCallback(
    (drop: ResolvedDrop) => {
      updatePrefs((prev) => ({
        ...prev,
        order: drop.nextOrder,
        ...(drop.nextParents ? { parents: drop.nextParents } : { parents: undefined }),
      }));
    },
    [updatePrefs],
  );

  return (
    <SidebarTree
      rootLabel={rootLabel}
      basePath={basePath}
      orderedTree={orderedTree}
      baseIndex={baseIndex}
      prefs={prefs}
      collapsedIds={collapsedIds}
      localReparent
      onToggleGroup={toggleGroup}
      onExpandGroup={expandGroup}
      onSetCollapsed={setCollapsed}
      onCommitDrop={handleCommitDrop}
    />
  );
}
