import { Dynamic } from "@solidjs/web";
import { createEffect, createMemo, createSignal, For, onCleanup, Show, type Component } from "solid-js";
import { ContainedPage } from "@/components/contained";
import { PageFrame } from "@/components/page-frame";
import { ErrorMessage, LoadError, LoadingState } from "@/components/ui/status";
import { loadNode } from "@/features/nodes/api";
import type { LeafType, StoredNode } from "@/features/nodes/node";
import { loadedNodes, onNodesRefresh, refreshNodes } from "@/features/nodes/nodes";
import { timeline } from "@/features/timeline/timeline";
import { failure, success, type Result } from "@/lib/result";
import { currentPath } from "@/lib/router";
import { parseItemPath } from "@/lib/routes";

type View = Component<{ node: StoredNode }>;
const VIEWS: Record<LeafType<"Workspaces">, () => Promise<View>> = {
  SCHEMATIC: () => import("@/features/schematic/schematic-workspace").then((m) => m.SchematicWorkspace),
  GRID: () => import("@/features/grid/grid-workspace").then((m) => m.GridWorkspace),
  TABLE: async () => () => (
    <PageFrame>
      <ErrorMessage text="Table workspaces are unavailable. Create a grid or schematic in Explorer." />
    </PageFrame>
  ),
};

const NOT_FOUND = failure("Workspace not found", 404);

async function loadWorkspace(id: string): Promise<Result<{ readonly node: StoredNode; readonly View: View }>> {
  void VIEWS.SCHEMATIC();
  const node = await loadNode(id);
  if (!node.ok) return node;
  const { type, isArchived } = node.value;
  if (isArchived || !Object.hasOwn(VIEWS, type)) return NOT_FOUND;
  const View = await VIEWS[type as keyof typeof VIEWS]();
  return success({ node: node.value, View });
}

const HOLD_MS = 300;

export function WorkspacePage() {
  const id = () => {
    const item = parseItemPath(currentPath());
    return item?.tab === "explorer" ? item.id : undefined;
  };
  // Workspaces share the shown moment. Every other page is live.
  onCleanup(() => timeline.goLive());
  const [workspace, setWorkspace] = createSignal<Awaited<ReturnType<typeof loadWorkspace>>>();
  createEffect(id, (id) => {
    if (id === undefined) return timeline.goLive();
    let isLeft = false;
    let generation = 0;
    // The last workspace stays until this one is loaded, unless that takes long.
    const timer = setTimeout(() => setWorkspace(undefined), HOLD_MS);
    const load = async () => {
      const request = ++generation;
      const loaded = await loadWorkspace(id);
      if (isLeft || request !== generation) return;
      clearTimeout(timer);
      setWorkspace(loaded);
    };
    void load();
    const stop = onNodesRefresh(load);
    return () => {
      isLeft = true;
      clearTimeout(timer);
      stop();
    };
  });

  // An archived parent also hides its workspaces, even if the child itself has no archive flag.
  const hidden = () => {
    const tree = loadedNodes("Workspaces");
    return tree && !tree.some((node) => node.id === id());
  };
  const found = createMemo(() => {
    const loaded = workspace();
    return loaded?.ok && !hidden() ? [loaded.value] : [];
  });
  const problem = createMemo(() => {
    if (hidden()) return NOT_FOUND;
    const loaded = workspace();
    return loaded && !loaded.ok ? loaded : null;
  });
  return (
    <For
      each={found()}
      keyed={({ node }) => node.id}
      fallback={
        <PageFrame>
          <Show when={problem()} fallback={<LoadingState label="Loading workspace" />}>
            {(problem) => (
              <Show
                when={problem().status === 404 || problem().status === 422}
                fallback={<LoadError what="workspace" text={problem().error} onRetry={refreshNodes} />}
              >
                <ErrorMessage text="Workspace not found" />
              </Show>
            )}
          </Show>
        </PageFrame>
      }
    >
      {(found) => (
        <ContainedPage>
          <Dynamic component={found().View} node={found().node} />
        </ContainedPage>
      )}
    </For>
  );
}
