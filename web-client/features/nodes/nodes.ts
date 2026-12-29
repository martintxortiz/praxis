import { createSignal, type Accessor } from "solid-js";
import { telemetry } from "@/features/channels/telemetry";
import { channelTypes, channelUnits } from "@/features/channels/units";
import { loadNodes } from "./api";
import { channelKey, isLeaf, unitsByKey, type Node, type TreeName } from "./node";

type Loaded<T extends TreeName> = readonly Node<T>[] | null | undefined;

function createTree<T extends TreeName>(name: T, onLoad?: (nodes: readonly Node<T>[]) => void) {
  const [nodes, setNodes] = createSignal<Loaded<T>>();
  let latest = Promise.resolve();
  let generation = 0;
  // A newer load replaces this one. The caller then waits for the newer result.
  const load = (): Promise<void> => {
    const request = ++generation;
    latest = loadNodes(name).then((loaded) => {
      if (request !== generation) return latest;
      if (loaded) onLoad?.(loaded);
      setNodes(() => loaded);
    });
    return latest;
  };
  return { nodes, load };
}

const trees = {
  Workspaces: createTree("Workspaces"),
  Channels: createTree("Channels", (channels) => {
    const measured = channels.filter(({ type }) => type !== "COMMAND");
    channelUnits.set(unitsByKey(measured));
    channelTypes.set(new Map(measured.map((channel) => [channelKey(channel), channel.dataType])));
  }),
  Devices: createTree("Devices"),
};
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

export const deviceName = (key: string) => nodesOf("Devices").find((node) => isLeaf(node) && node.key === key)?.name ?? key;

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
