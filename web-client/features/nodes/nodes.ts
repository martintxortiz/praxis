import { createSignal, type Accessor } from "solid-js";
import { telemetry } from "@/features/channels/telemetry";
import { loadNodes } from "./api";
import type { Node, TreeName } from "./node";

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

export const refreshNodes = async () => void (await Promise.all([...loaders].map((run) => run())));

export function onNodesRefresh(run: () => Promise<void>) {
  loaders.add(run);
  return () => void loaders.delete(run);
}

void refreshNodes();
telemetry.onTreeChange(refreshNodes);

export const loadedNodes = <T extends TreeName>(tree: T): Loaded<T> =>
  (trees as { readonly [K in TreeName]: { readonly nodes: Accessor<Loaded<K>> } })[tree].nodes();
const NONE: readonly never[] = [];
export const nodesOf = <T extends TreeName>(tree: T): readonly Node<T>[] => loadedNodes(tree) ?? NONE;

const [pending, setPending] = createSignal<readonly (readonly string[])[]>([]);

export const isPending = (id: string) => pending().some((ids) => ids.includes(id));

export async function whilePending<R>(ids: readonly string[], work: () => Promise<R>): Promise<R> {
  const entry = [...ids];
  setPending((current) => [...current, entry]);
  try {
    return await work();
  } finally {
    setPending((current) => current.filter((other) => other !== entry));
  }
}
