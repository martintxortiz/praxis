import { cookies } from "next/headers";
import { Suspense } from "react";
import { readTreePrefs, treeCookie } from "@/components/tree/tree-prefs";
import { Loading } from "@/components/ui/loading";
import { getNodes } from "./api";
import type { TreeName } from "./node";
import { NodeTree } from "./node-tree";
import { NODE_TREES } from "./node-trees";

/** Sidebar panel with one of the node trees. */
export const NodeTreePanel = ({ tree }: { tree: TreeName }) => (
  <Suspense fallback={<Loading label={`Loading ${tree.toLowerCase()}`} />}>
    <LoadedPanel tree={tree} />
  </Suspense>
);

async function LoadedPanel({ tree }: { tree: TreeName }) {
  const [nodes, cookieStore] = await Promise.all([getNodes(tree), cookies()]);
  const prefs = readTreePrefs(cookieStore.get(treeCookie(NODE_TREES[tree].tab))?.value);
  return <NodeTree treeName={tree} nodes={nodes} initialPrefs={prefs} />;
}
