import { ChevronRight, Folder } from "@carbon/icons-react";
import { CircularDots } from "loading-dev";
import { OverflowText } from "@/components/ui/overflow-text";
import { TREE_ROW, treeIndent } from "@/components/ui/tree-row";
import { cn } from "@/lib/cn";
import type { DropTarget, TreeNode } from "./tree";

/** Everything that changes how a row of the tree looks. */
export interface RowLook {
  readonly isSelected: boolean;
  readonly isActive: boolean;
  readonly isMenuOpen: boolean;
  /** A folder around the active item. */
  readonly leadsToActive: boolean;
  readonly dropAt: DropTarget["position"] | null;
}

const isHighlighted = ({ isSelected, isActive, leadsToActive, dropAt }: RowLook) => isSelected || isActive || leadsToActive || dropAt === "inside";

function rowColors(look: RowLook): string {
  if (look.dropAt === "inside") return "bg-accent/15 text-white ring-1 ring-inset ring-accent/70";
  if (look.isSelected) return "bg-accent/35 text-white hover:bg-accent/45";
  if (look.isActive) return "bg-surface-active text-white hover:bg-surface-hover";
  if (look.isMenuOpen) return cn("bg-surface-hover hover:bg-surface-hover", isHighlighted(look) ? "text-white" : "text-neutral-200");
  return cn("hover:bg-surface-hover", isHighlighted(look) ? "text-white" : "text-neutral-400 hover:text-neutral-200");
}

export const rowClass = (look: RowLook) => cn(TREE_ROW, look.isMenuOpen && "outline-1 -outline-offset-1 outline-accent/70", rowColors(look));

export function RowContent({
  node,
  look,
  depth,
  isOpen,
  isPending,
  hasFolderBeside,
}: {
  node: TreeNode;
  look: RowLook;
  depth: number;
  isOpen: boolean;
  isPending: boolean;
  /** Leaves room for an arrow, so that names line up. */
  hasFolderBeside: boolean;
}) {
  const { dropAt } = look;
  const Icon = node.isGroup ? Folder : node.icon;
  const iconColor = isHighlighted(look) ? "text-white" : "text-neutral-400";
  return (
    <>
      {(dropAt === "before" || dropAt === "after") && (
        <span
          aria-hidden="true"
          className={cn("pointer-events-none absolute right-1.5 z-10 h-0.5 rounded-full bg-accent", dropAt === "before" ? "-top-px" : "-bottom-px")}
          style={{ left: treeIndent(depth) }}
        />
      )}
      <span className="flex shrink-0 items-center gap-0.5 empty:hidden">
        {node.isGroup && node.children.length > 0 ? (
          <ChevronRight
            size={16}
            aria-hidden="true"
            className={cn("shrink-0", isOpen && "rotate-90", isHighlighted(look) ? "text-white" : "text-neutral-500")}
          />
        ) : (
          hasFolderBeside && <span aria-hidden="true" className="w-4 shrink-0" />
        )}
        {isPending ? (
          <CircularDots size={16} className={cn("shrink-0", iconColor)} />
        ) : (
          Icon && <Icon size={16} className={cn("shrink-0", iconColor)} />
        )}
        {node.detail && (
          <span role="img" aria-label={node.detail.label} title={node.detail.label}>
            <node.detail.icon size={16} aria-hidden="true" className={cn("shrink-0", isHighlighted(look) ? "text-white" : "text-neutral-500")} />
          </span>
        )}
      </span>
      <OverflowText className={node.isMono ? "font-mono" : undefined}>{node.name}</OverflowText>
      {node.showsKey && <span className="ml-auto shrink-0 pl-2 font-mono text-neutral-500">{node.key}</span>}
    </>
  );
}
