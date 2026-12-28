import { telemetry } from "@/features/channels/telemetry";

const loaders = new Set<() => Promise<void>>();

/** Loads the trees and the open workspace again, after something in them changed. */
export async function refreshNodes() {
  await Promise.all([...loaders].map((load) => load()));
}

export function onNodesRefresh(load: () => Promise<void>) {
  loaders.add(load);
  return () => void loaders.delete(load);
}

telemetry.onTreeChange(refreshNodes);
