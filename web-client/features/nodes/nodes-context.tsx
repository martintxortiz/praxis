import { createContext, use, useCallback, useEffect, useState, type ReactNode } from "react";
import { loadNodes } from "./api";
import type { Node, TreeName } from "./node";
import { onNodesRefresh } from "./refresh";

/** Undefined while the nodes load, and null when they could not be loaded. */
type Trees = { readonly [T in TreeName]?: readonly Node<T>[] | null };

interface NodesContext {
  readonly trees: Trees;
  readonly pendingIds: ReadonlySet<string>;
  /** Shows these nodes as busy until the work is done. */
  readonly whilePending: <R>(ids: readonly string[], work: () => Promise<R>) => Promise<R>;
}

const Context = createContext<NodesContext | null>(null);

/** Makes the trees available to the whole dashboard. Each one appears as soon as it is there. */
export function NodesProvider({ children }: { children: ReactNode }) {
  const [trees, setTrees] = useState<Trees>({});
  useEffect(() => {
    const load = async (tree: TreeName) => {
      const nodes = await loadNodes(tree);
      setTrees((current) => ({ ...current, [tree]: nodes }));
    };
    const loadAll = async () => void (await Promise.all([load("Workspaces"), load("Channels"), load("Devices")]));
    void loadAll();
    return onNodesRefresh(loadAll);
  }, []);
  /** One entry for each piece of work, because several can involve the same node. */
  const [pending, setPending] = useState<readonly (readonly string[])[]>([]);
  const whilePending = useCallback(async <R,>(ids: readonly string[], work: () => Promise<R>) => {
    const entry = [...ids];
    setPending((current) => [...current, entry]);
    try {
      return await work();
    } finally {
      setPending((current) => current.filter((other) => other !== entry));
    }
  }, []);
  return <Context value={{ trees, pendingIds: new Set(pending.flat()), whilePending }}>{children}</Context>;
}

export function useNodesContext() {
  const context = use(Context);
  if (!context) throw new Error("This component must be inside <NodesProvider>");
  return context;
}

const NONE: readonly never[] = [];

/** The nodes of a tree. None while they load. */
export const useNodes = <T extends TreeName>(tree: T): readonly Node<T>[] => useNodesContext().trees[tree] ?? NONE;
