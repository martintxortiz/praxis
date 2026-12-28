import { Dynamic } from "@solidjs/web";
import { createMemo, createSignal, onCleanup, Show, untrack, type Component } from "solid-js";
import { PageFrame } from "@/components/page-frame";
import { ErrorMessage } from "@/components/ui/error-message";
import { LoadError } from "@/components/ui/load-error";
import { Loading } from "@/components/ui/loading";
import { loadNode } from "@/features/nodes/api";
import type { LeafType, StoredNode } from "@/features/nodes/node";
import { onNodesRefresh, refreshNodes } from "@/features/nodes/nodes";
import type { Result } from "@/lib/result";

type View = Component<{ node: StoredNode }>;
const Empty: View = () => <PageFrame />;

/** The page of each type of workspace, loaded when first needed. A new type needs an entry here, and one in `features/nodes/node.ts`. */
const VIEWS: Record<LeafType<"Workspaces">, () => Promise<View>> = {
  SCHEMATIC: () => import("@/features/schematic/schematic-workspace").then((m) => m.SchematicWorkspace),
  GRID: () => import("@/features/grid/grid-workspace").then((m) => m.GridWorkspace),
  TABLE: async () => Empty, // A table can be created and organised, but shows an empty page.
};

async function loadWorkspace(id: string): Promise<Result<{ readonly node: StoredNode; readonly View: View }>> {
  void VIEWS.SCHEMATIC(); // Every type needs most of this code, so it does not wait for the node.
  const node = await loadNode(id);
  if (!node.ok) return node;
  const { type, isArchived } = node.value;
  // A type without a view shows an empty page.
  const View = !isArchived && Object.hasOwn(VIEWS, type) ? await VIEWS[type as keyof typeof VIEWS]() : Empty;
  return { ok: true, value: { node: node.value, View } };
}

/** The id never changes, because every address has a page of its own. */
export function WorkspacePage(props: { id: string }) {
  const id = untrack(() => props.id);
  const [workspace, setWorkspace] = createSignal<Awaited<ReturnType<typeof loadWorkspace>>>();
  let isLeft = false;
  const load = async () => {
    const loaded = await loadWorkspace(id);
    if (!isLeft) setWorkspace(loaded);
  };
  void load();
  const stop = onNodesRefresh(load);
  onCleanup(() => {
    isLeft = true;
    stop();
  });

  const found = createMemo(() => {
    const loaded = workspace();
    return loaded?.ok ? loaded.value : null;
  });
  const problem = createMemo(() => {
    const loaded = workspace();
    return loaded && !loaded.ok ? loaded : null;
  });
  return (
    <Show
      when={found()}
      fallback={
        <PageFrame>
          <Show when={problem()} fallback={<Loading label="Loading workspace" />}>
            {(problem) => (
              // The API answers 422 when the address does not contain a valid id.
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
      {(found) => <Dynamic component={found().View} node={found().node} />}
    </Show>
  );
}
