import { useEffect, useState, type ComponentType } from "react";
import { PageFrame } from "@/components/page-frame";
import { ErrorMessage } from "@/components/ui/error-message";
import { LoadError } from "@/components/ui/load-error";
import { Loading } from "@/components/ui/loading";
import { loadNode } from "@/features/nodes/api";
import type { LeafType, StoredNode } from "@/features/nodes/node";
import { onNodesRefresh, refreshNodes } from "@/features/nodes/refresh";
import type { Result } from "@/lib/result";

type View = ComponentType<{ node: StoredNode }>;
const Empty: View = () => <PageFrame />;

/** The page of each type of workspace, loaded when first needed. A new type needs an entry here, and one in `features/nodes/node.ts`. */
const VIEWS: Record<LeafType<"Workspaces">, () => Promise<View>> = {
  SCHEMATIC: () => import("@/features/schematic/schematic-workspace").then((m) => m.SchematicWorkspace),
  GRID: () => import("@/features/grid/grid-workspace").then((m) => m.GridWorkspace),
  TABLE: async () => Empty, // A table can be created and organised, but shows an empty page.
};

async function loadWorkspace(id: string): Promise<Result<{ readonly node: StoredNode; readonly View: View }>> {
  const node = await loadNode(id);
  if (!node.ok) return node;
  const { type, isArchived } = node.value;
  // A type without a view shows an empty page.
  const View = !isArchived && Object.hasOwn(VIEWS, type) ? await VIEWS[type as keyof typeof VIEWS]() : Empty;
  return { ok: true, value: { node: node.value, View } };
}

/** Needs the id as its key. */
export function WorkspacePage({ id }: { id: string }) {
  const [workspace, setWorkspace] = useState<Awaited<ReturnType<typeof loadWorkspace>>>();
  useEffect(() => {
    let isLeft = false;
    const load = async () => {
      const loaded = await loadWorkspace(id);
      if (!isLeft) setWorkspace(loaded);
    };
    void load();
    const stop = onNodesRefresh(load);
    return () => {
      isLeft = true;
      stop();
    };
  }, [id]);

  if (workspace?.ok) return <workspace.value.View node={workspace.value.node} />;
  // The API answers 422 when the address does not contain a valid id.
  const isMissing = workspace?.status === 404 || workspace?.status === 422;
  return (
    <PageFrame>
      {!workspace ? (
        <Loading label="Loading workspace" />
      ) : isMissing ? (
        <ErrorMessage text="Workspace not found" />
      ) : (
        <LoadError what="workspace" text={workspace.error} onRetry={refreshNodes} />
      )}
    </PageFrame>
  );
}
