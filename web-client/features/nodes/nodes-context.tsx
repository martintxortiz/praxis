"use client";

import { useRouter } from "next/navigation";
import { createContext, use, useCallback, useEffect, useState, type ReactNode } from "react";
import { telemetry } from "@/features/channels/telemetry";
import type { Node, TreeName } from "./node";

/** Null when the nodes could not be loaded. */
type NodePromises = { readonly [T in TreeName]: Promise<readonly Node<T>[] | null> };

interface NodesContext {
  readonly promises: NodePromises;
  readonly pendingIds: ReadonlySet<string>;
  /** Shows these nodes as busy until the work is done. */
  readonly whilePending: <R>(ids: readonly string[], work: () => Promise<R>) => Promise<R>;
}

const Context = createContext<NodesContext | null>(null);

/** Makes the trees available to the whole dashboard. They are promises, so that nothing has to wait for them. */
export function NodesProvider({ promises, children }: { promises: NodePromises; children: ReactNode }) {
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
  const router = useRouter();
  useEffect(() => telemetry.onTreeChange(() => router.refresh()), [router]);
  return <Context value={{ promises, pendingIds: new Set(pending.flat()), whilePending }}>{children}</Context>;
}

export function useNodesContext() {
  const context = use(Context);
  if (!context) throw new Error("This component must be inside <NodesProvider>");
  return context;
}

/** The nodes of a tree. Suspends while they load, so it needs a <Suspense> around it. */
export const useNodes = <T extends TreeName>(tree: T): readonly Node<T>[] => use(useNodesContext().promises[tree]) ?? [];
