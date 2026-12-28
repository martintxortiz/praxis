import type { CarbonIconType } from "@carbon/icons-react";
import { CircularDots } from "loading-dev";
import { useSyncExternalStore } from "react";
import { OverflowText } from "@/components/ui/overflow-text";
import { isLeaf, type TreeName } from "@/features/nodes/node";
import { NODE_TREES, NODE_TYPES } from "@/features/nodes/node-trees";
import { useNodes, useNodesContext } from "@/features/nodes/nodes-context";
import { cn } from "@/lib/cn";
import { currentPath, onNavigate } from "@/lib/router";
import { parseItemPath } from "@/lib/routes";

/** Name of the open item, in the header and on the browser tab. */
export function PageTitle() {
  const path = parseItemPath(useSyncExternalStore(onNavigate, currentPath));
  switch (path?.tab) {
    case "explorer":
      return <NodeTitle tree="Workspaces" id={path.id} />;
    case "channels":
      return <NodeTitle tree="Channels" id={path.id} />;
    case "devices":
      return <NodeTitle tree="Devices" id={path.id} />;
    default:
      return <Title />;
  }
}

/** The title of a node. A folder or an item that does not exist shows the name of the app. */
function NodeTitle({ tree, id }: { tree: TreeName; id: string }) {
  const node = useNodes(tree).find((other) => other.id === id);
  const { pendingIds } = useNodesContext();
  if (!node || !isLeaf(node)) return <Title />;
  return <Title name={node.name} icon={NODE_TYPES[node.type].icon} isMono={NODE_TREES[tree].isMono} isPending={pendingIds.has(id)} />;
}

function Title({ name, icon: Icon, isMono, isPending }: { name?: string; icon?: CarbonIconType; isMono?: boolean; isPending?: boolean }) {
  return (
    <>
      {/* React moves this to the document's head. */}
      <title>{name ?? "Praxis"}</title>
      {!name && <h1 className="sr-only">Praxis</h1>}
      {name && (
        <div className="flex min-w-0 items-center gap-2 pl-[9px]">
          {isPending ? (
            <CircularDots size={16} className="shrink-0 text-neutral-400" />
          ) : (
            Icon && <Icon size={16} aria-hidden="true" className="shrink-0 text-neutral-400" />
          )}
          <h1 className={cn("min-w-0 text-[13px] text-neutral-200", isMono && "font-mono")}>
            <OverflowText>{name}</OverflowText>
          </h1>
        </div>
      )}
    </>
  );
}
