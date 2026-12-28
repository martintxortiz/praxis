import { Show } from "solid-js";
import { Icon } from "@/components/ui/icon";
import { ChevronRightIcon, FolderIcon } from "@/components/ui/icons";
import { OverflowText } from "@/components/ui/overflow-text";
import { Spinner } from "@/components/ui/spinner";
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

export function RowContent(props: {
  node: TreeNode;
  look: RowLook;
  depth: number;
  isOpen: boolean;
  isPending: boolean;
  /** Leaves room for an arrow, so that names line up. */
  hasFolderBeside: boolean;
}) {
  const color = (muted: string) => (isHighlighted(props.look) ? "text-white" : muted);
  return (
    <>
      <Show when={props.look.dropAt === "before" || props.look.dropAt === "after"}>
        <span
          aria-hidden="true"
          class={cn(
            "pointer-events-none absolute right-1.5 z-10 h-0.5 rounded-full bg-accent",
            props.look.dropAt === "before" ? "-top-px" : "-bottom-px",
          )}
          style={{ left: `${treeIndent(props.depth)}px` }}
        />
      </Show>
      <span class="flex shrink-0 items-center gap-0.5 empty:hidden">
        <Show
          when={props.node.isGroup && props.node.children.length > 0}
          fallback={
            <Show when={props.hasFolderBeside}>
              <span class="w-4 shrink-0" />
            </Show>
          }
        >
          <Icon icon={ChevronRightIcon} class={cn(props.isOpen && "rotate-90", color("text-neutral-500"))} />
        </Show>
        <Show when={!props.isPending} fallback={<Spinner class={color("text-neutral-400")} />}>
          <Show when={props.node.isGroup ? FolderIcon : props.node.icon}>{(icon) => <Icon icon={icon()} class={color("text-neutral-400")} />}</Show>
        </Show>
        <Show when={props.node.detail}>
          {(detail) => (
            <span role="img" aria-label={detail().label} title={detail().label}>
              <Icon icon={detail().icon} class={color("text-neutral-500")} />
            </span>
          )}
        </Show>
      </span>
      <OverflowText class={cn(props.node.isMono && "font-mono")}>{props.node.name}</OverflowText>
      <Show when={props.node.showsKey}>
        <span class="ml-auto shrink-0 pl-2 font-mono text-neutral-500">{props.node.key}</span>
      </Show>
      <Show when={props.node.note}>
        {/* Gives way before the name does. */}
        <OverflowText class="ml-auto shrink-[9999] pl-2 text-neutral-500">{props.node.note}</OverflowText>
      </Show>
    </>
  );
}
