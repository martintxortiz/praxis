import { createEffect, createMemo, Show } from "solid-js";
import { Icon } from "@/components/ui/icon";
import { OverflowText } from "@/components/ui/overflow-text";
import { Spinner } from "@/components/ui/spinner";
import { telemetry } from "@/features/channels/telemetry";
import { countActive } from "@/features/events/event";
import { isLeaf, TREE_NAMES, type Node } from "@/features/nodes/node";
import { NODE_TREES, NODE_TYPES } from "@/features/nodes/node-trees";
import { isPending, nodesOf } from "@/features/nodes/nodes";
import { cn } from "@/lib/cn";
import { follow } from "@/lib/follow";
import { currentPath } from "@/lib/router";
import { parseItemPath } from "@/lib/routes";

export function PageTitle() {
  const open = createMemo(() => {
    const path = parseItemPath(currentPath());
    const tree = TREE_NAMES.find((name) => NODE_TREES[name].tab === path?.tab);
    const nodes: readonly Node[] = tree ? nodesOf(tree) : [];
    const node = nodes.find(({ id }) => id === path?.id);
    return tree && node && isLeaf(node) ? { id: node.id, name: node.name, icon: NODE_TYPES[node.type].icon, isMono: NODE_TREES[tree].isMono } : null;
  });
  // The browser tab counts the active alerts, so that they are noticed from another tab.
  const events = follow(telemetry.onEventsChange, telemetry.events);
  const isConnected = follow(telemetry.onStateChange, () => telemetry.state() === "connected");
  const activeCount = createMemo(() => (isConnected() ? countActive(events()).reduce((total, { count }) => total + count, 0) : 0));
  createEffect(
    () => `${activeCount() > 0 ? `(${activeCount()}) ` : ""}${open()?.name ?? "Praxis"}`,
    (title) => void (document.title = title),
  );

  return (
    <div aria-live="polite" class="flex min-w-0 items-center gap-2">
      <Show when={open()} fallback={<h1 class="sr-only">Praxis</h1>}>
        {(item) => (
          <>
            <Show when={isPending(item().id)} fallback={<Icon icon={item().icon} class="ml-[9px] text-neutral-400" />}>
              <Spinner class="ml-[9px] text-neutral-400" />
            </Show>
            <h1 class={cn("min-w-0 text-[13px] text-neutral-200", item().isMono && "font-mono")}>
              <OverflowText>{item().name}</OverflowText>
            </h1>
          </>
        )}
      </Show>
    </div>
  );
}
