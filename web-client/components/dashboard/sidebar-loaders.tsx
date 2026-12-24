import { cookies } from "next/headers";
import { Suspense } from "react";
import type { TreeKind } from "@/lib/nodes";
import { getNodes } from "@/lib/praxis-api";
import { parseTreePrefsCookie, treePrefsCookieName } from "@/lib/preferences";
import { NodeExplorer, SidebarLoading, StaticTree } from "./node-explorer";

async function ApiTreeData({ tree }: { tree: TreeKind }) {
  const scope = tree === "Workspaces" ? "explorer" : "channels";
  const [nodes, cookieStore] = await Promise.all([getNodes(tree), cookies()]);
  const initialPrefs = parseTreePrefsCookie(
    cookieStore.get(treePrefsCookieName(scope))?.value,
  );

  return (
    <NodeExplorer
      treeKind={tree}
      nodes={nodes}
      initialPrefs={initialPrefs}
    />
  );
}

export function NodeTreePanel({ tree }: { tree: TreeKind }) {
  return (
    <Suspense fallback={<SidebarLoading />}>
      <ApiTreeData tree={tree} />
    </Suspense>
  );
}

async function StaticTreeData({ tab }: { tab: "runs" | "devices" }) {
  const cookieStore = await cookies();
  const initialPrefs = parseTreePrefsCookie(
    cookieStore.get(treePrefsCookieName(tab))?.value,
  );

  return <StaticTree tab={tab} initialPrefs={initialPrefs} />;
}

export function StaticTreePanel({ tab }: { tab: "runs" | "devices" }) {
  return (
    <Suspense fallback={null}>
      <StaticTreeData tab={tab} />
    </Suspense>
  );
}
