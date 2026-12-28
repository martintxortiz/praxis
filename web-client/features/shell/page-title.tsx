import { createEffect, createMemo, Show } from "solid-js";
import { Icon } from "@/components/ui/icon";
import { OverflowText } from "@/components/ui/overflow-text";
import { Spinner } from "@/components/ui/spinner";
import { isLeaf, type Node, type TreeName } from "@/features/nodes/node";
import { NODE_TREES, NODE_TYPES } from "@/features/nodes/node-trees";
import { isPending, nodesOf } from "@/features/nodes/nodes";
import { cn } from "@/lib/cn";
import { currentPath } from "@/lib/router";
import { parseItemPath } from "@/lib/routes";

const TREES = Object.keys(NODE_TREES) as TreeName[];

/** Name of the open item, in the header and on the browser tab. A folder or an item that does not exist shows the name of the app. */
export function PageTitle() {
  const open = createMemo(() => {
    const path = parseItemPath(currentPath());
    const tree = TREES.find((name) => NODE_TREES[name].tab === path?.tab);
    const nodes: readonly Node[] = tree ? nodesOf(tree) : [];
    const node = nodes.find(({ id }) => id === path?.id);
    return tree && node && isLeaf(node) ? { id: node.id, name: node.name, icon: NODE_TYPES[node.type].icon, isMono: NODE_TREES[tree].isMono } : null;
  });
  createEffect(
    () => open()?.name ?? "Praxis",
    (title) => void (document.title = title),
  );

  return (
    // Tells screen readers that another page is open, because the browser does not load one.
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
