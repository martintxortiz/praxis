import type { JSX } from "@solidjs/web";
import { flush, onCleanup, onSettled, Show } from "solid-js";
import { Icon } from "@/components/ui/icon";
import { ChevronRightIcon } from "@/components/ui/icons";
import { OverflowText } from "@/components/ui/overflow-text";
import { FOCUS_RING } from "@/components/ui/styles";
import { TreeBranch, treeIndent } from "@/components/ui/tree-row";
import { cn } from "@/lib/cn";

const DEPTH_STEP = 16;
const SCROLL_MARGIN = 8;
const indentFor = (depth: number) => treeIndent(0) + depth * DEPTH_STEP;

function scrollContainerOf(element: HTMLElement): HTMLElement | null {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    const overflowY = getComputedStyle(parent).overflowY;
    if (overflowY === "auto" || overflowY === "scroll") return parent;
  }
  return null;
}

function revealSection(element: HTMLElement) {
  const scroller = scrollContainerOf(element);
  if (!scroller) return;
  const view = scroller.getBoundingClientRect();
  const box = element.getBoundingClientRect();
  const behavior: ScrollBehavior = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
  const overflow = box.bottom - view.bottom + SCROLL_MARGIN;
  if (overflow > 0) {
    // Keep the section header visible when the expanded content is taller than the panel.
    const delta = Math.min(overflow, Math.max(0, box.top - view.top));
    if (delta > 0) scroller.scrollBy({ top: delta, behavior });
    return;
  }
  if (box.top < view.top) {
    scroller.scrollBy({ top: box.top - view.top - SCROLL_MARGIN, behavior });
  }
}

// A collapsible group in the properties panel that shares the chevron and branch line of the tree.
export function PropertySection(props: {
  title: string;
  depth?: number;
  isOpen: boolean;
  canExpand?: boolean;
  isContainer?: boolean;
  revealOnMount?: boolean;
  titleClass?: string;
  lead?: JSX.Element;
  actions?: JSX.Element;
  onToggle: () => void;
  children: JSX.Element;
}) {
  let section: HTMLElement | undefined;
  let frame: number | null = null;
  const indent = () => indentFor(props.depth ?? 0);
  const canExpand = () => props.canExpand ?? true;
  const isOpen = () => canExpand() && props.isOpen;

  const cancelReveal = () => {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
  };
  onCleanup(cancelReveal);

  const scheduleReveal = () => {
    cancelReveal();
    frame = requestAnimationFrame(() => {
      frame = null;
      if (section && isOpen()) revealSection(section);
    });
  };

  onSettled(() => {
    if (props.revealOnMount && isOpen()) scheduleReveal();
  });

  const toggle = () => {
    const willOpen = !isOpen();
    props.onToggle();
    if (!willOpen) return;
    flush();
    scheduleReveal();
  };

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
    <section ref={(element) => (section = element)} aria-label={props.title} class="flex flex-col gap-px">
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
            onClick={toggle}
            onKeyDown={(e) => {
              if (e.key !== (isOpen() ? "ArrowLeft" : "ArrowRight")) return;
              e.preventDefault();
              toggle();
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
