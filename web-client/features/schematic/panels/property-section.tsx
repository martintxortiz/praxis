import type { JSX } from "@solidjs/web";
import { Show } from "solid-js";
import { Icon } from "@/components/ui/icon";
import { ChevronRightIcon } from "@/components/ui/icons";
import { OverflowText } from "@/components/ui/overflow-text";
import { FOCUS_RING } from "@/components/ui/styles";
import { TreeBranch, treeIndent } from "@/components/ui/tree-row";
import { cn } from "@/lib/cn";

const DEPTH_STEP = 16;
const indentFor = (depth: number) => treeIndent(0) + depth * DEPTH_STEP;

// A collapsible group in the properties panel that shares the chevron and branch line of the tree.
export function PropertySection(props: {
  title: string;
  depth?: number;
  isOpen: boolean;
  canExpand?: boolean;
  isContainer?: boolean;
  titleClass?: string;
  lead?: JSX.Element;
  actions?: JSX.Element;
  onToggle: () => void;
  children: JSX.Element;
}) {
  const indent = () => indentFor(props.depth ?? 0);
  const canExpand = () => props.canExpand ?? true;
  const isOpen = () => canExpand() && props.isOpen;

  const headerContent = () => (
    <>
      <Show when={canExpand()} fallback={<span aria-hidden="true" class="w-4 shrink-0" />}>
        <Icon icon={ChevronRightIcon} class={cn("shrink-0 text-neutral-500", isOpen() && "rotate-90")} />
      </Show>
      {props.lead}
      <OverflowText class={props.titleClass}>{props.title}</OverflowText>
    </>
  );

  return (
    <section aria-label={props.title} class="flex flex-col gap-px">
      <div class="flex h-6.5 items-center rounded-[2px] hover:bg-surface-hover">
        <Show
          when={canExpand()}
          fallback={
            <div
              style={{ "padding-left": `${indent()}px` }}
              class="flex h-full min-w-0 flex-1 items-center gap-2 pr-1.5 text-[13px] text-neutral-400 select-none"
            >
              {headerContent()}
            </div>
          }
        >
          <button
            type="button"
            aria-expanded={isOpen() ? "true" : "false"}
            onClick={() => props.onToggle()}
            onKeyDown={(e) => {
              if (e.key !== (isOpen() ? "ArrowLeft" : "ArrowRight")) return;
              e.preventDefault();
              props.onToggle();
            }}
            style={{ "padding-left": `${indent()}px` }}
            class={cn(
              FOCUS_RING,
              "flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-[2px] pr-1.5 text-left text-[13px] select-none",
              isOpen() ? "text-neutral-200" : "text-neutral-400 hover:text-neutral-200",
            )}
          >
            {headerContent()}
          </button>
        </Show>
        {props.actions}
      </div>
      <Show when={isOpen()}>
        <TreeBranch indent={indent()}>
          <Show
            when={props.isContainer}
            fallback={
              <div class="flex flex-col gap-1.5 pt-1 pb-1.5" style={{ "padding-left": `${indent() + DEPTH_STEP}px` }}>
                {props.children}
              </div>
            }
          >
            {props.children}
          </Show>
        </TreeBranch>
      </Show>
    </section>
  );
}
