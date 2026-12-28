import { createSignal, type Accessor } from "solid-js";
import { telemetry } from "@/features/channels/telemetry";
import { loadNodes } from "./api";
import type { Node, TreeName } from "./node";

/** The trees, for every component. They start to load with the page. */

/** Undefined while the nodes load, and null when they could not be loaded. */
type Loaded<T extends TreeName> = readonly Node<T>[] | null | undefined;

function createTree<T extends TreeName>(name: T) {
  const [nodes, setNodes] = createSignal<Loaded<T>>();
  const load = async () => {
    const loaded = await loadNodes(name);
    setNodes(() => loaded);
  };
  return { nodes, load };
}

const trees = { Workspaces: createTree("Workspaces"), Channels: createTree("Channels"), Devices: createTree("Devices") };
const loaders = new Set(Object.values(trees).map(({ load }) => load));

/** Loads the trees and the open workspace again, after something in them changed. */
export const refreshNodes = async () => void (await Promise.all([...loaders].map((run) => run())));

/** Adds something that has to load again with the trees. */
export function onNodesRefresh(run: () => Promise<void>) {
  loaders.add(run);
  return () => void loaders.delete(run);
}

void refreshNodes();
telemetry.onTreeChange(refreshNodes);

export const loadedNodes = <T extends TreeName>(tree: T): Loaded<T> =>
  (trees as { readonly [K in TreeName]: { readonly nodes: Accessor<Loaded<K>> } })[tree].nodes();
const NONE: readonly never[] = [];
/** The nodes of a tree. None while they load. */
export const nodesOf = <T extends TreeName>(tree: T): readonly Node<T>[] => loadedNodes(tree) ?? NONE;

/** One entry for each piece of work, because several can involve the same node. */
const [pending, setPending] = createSignal<readonly (readonly string[])[]>([]);

/** Whether a node is being changed on the server. */
export const isPending = (id: string) => pending().some((ids) => ids.includes(id));

/** Shows these nodes as busy until the work is done. */
export async function whilePending<R>(ids: readonly string[], work: () => Promise<R>): Promise<R> {
  const entry = [...ids];
  setPending((current) => [...current, entry]);
  try {
    return await work();
  } finally {
    setPending((current) => current.filter((other) => other !== entry));
  }
}
