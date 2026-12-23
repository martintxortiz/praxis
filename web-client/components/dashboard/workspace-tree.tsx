"use client";

import { ErrorFilled } from "@carbon/icons-react";
import { CircularDots } from "loading-dev";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { buildWorkspaceTree, type WorkspaceNode } from "@/lib/dashboard-data";
import { TAB_ROUTES } from "@/lib/dashboard-routes";
import { expandStoredGroup, useIsHydrated, useTreeLayout } from "@/lib/storage";
import { applyTreeLayout, toFolderTree } from "@/lib/tree";
import { cn } from "@/lib/cn";
import { FOCUS_RING } from "@/lib/ui";
import { CreateNodeDialog } from "./create-node-dialog";
import { SidebarTree } from "./sidebar-tree";

export function WorkspaceLoading() {
  return (
    <div
      role="status"
      className="flex flex-1 items-center justify-center text-neutral-400"
    >
      <CircularDots size={16} />
    </div>
  );
}

function WorkspaceError() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  if (pending) return <WorkspaceLoading />;

  return (
    <div
      role="alert"
      className="flex h-full flex-col items-center justify-center gap-2 p-2 text-[13px] text-neutral-400"
    >
      <div className="flex items-center justify-center gap-2 text-center text-danger">
        <ErrorFilled size={16} className="shrink-0" />
        Couldn’t load workspaces.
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

export function WorkspaceTree({ nodes }: { nodes: WorkspaceNode[] | null }) {
  const hydrated = useIsHydrated();
  const [dialogState, setDialogState] = useState<{
    open: boolean;
    session: number;
    parentId?: string;
  }>({ open: false, session: 0 });
  const [layout] = useTreeLayout("explorer");

  const workspace = useMemo(
    () => (nodes ? buildWorkspaceTree(nodes) : null),
    [nodes],
  );

  // Derive the folder picker from the same local layout shown in the sidebar.
  const parentTree = useMemo(() => {
    if (!workspace?.rootId) return null;
    const laidOut = applyTreeLayout(workspace.tree, layout);
    return {
      id: workspace.rootId,
      name: workspace.rootLabel,
      children: toFolderTree(laidOut),
    };
  }, [workspace, layout]);

  if (!workspace) return <WorkspaceError />;
  if (!hydrated) return <WorkspaceLoading />;

  return (
    <>
      <SidebarTree
        storageKey="explorer"
        rootLabel={workspace.rootLabel}
        basePath={TAB_ROUTES.explorer}
        tree={workspace.tree}
        onCreate={(parentId) =>
          setDialogState((prev) => ({
            open: true,
            session: prev.session + 1,
            parentId,
          }))
        }
      />
      <CreateNodeDialog
        open={dialogState.open}
        session={dialogState.session}
        onOpenChange={(open) =>
          setDialogState((prev) => ({ ...prev, open }))
        }
        parentTree={parentTree}
        initialParentId={dialogState.parentId}
        onCreated={(parentId) => {
          if (parentId !== workspace.rootId) {
            expandStoredGroup("explorer", parentId);
          }
        }}
      />
    </>
  );
}
