import type { JSX } from "@solidjs/web";
import { Show } from "solid-js";
import { Icon, type IconShape } from "@/components/ui/icon";
import { IconButton } from "@/components/ui/icon-button";
import { OverflowMenuHorizontalIcon } from "@/components/ui/icons";
import { BUTTON } from "@/components/ui/styles";
import { cn } from "@/lib/cn";

export const PageFrame = (props: { children?: JSX.Element; sidePanel?: JSX.Element; railButtons?: JSX.Element }) => (
  <>
    <div class="relative flex min-h-0 min-w-0 flex-1">
      <main class="flex min-h-0 min-w-0 flex-1 flex-col overflow-auto">{props.children}</main>
      {props.sidePanel}
    </div>
    <aside aria-label="Secondary rail" class="flex w-9 shrink-0 flex-col items-center gap-0.5 border-l border-line py-1">
      <IconButton icon={OverflowMenuHorizontalIcon} label="More options" disabled />
      {props.railButtons}
    </aside>
  </>
);

export const PageSection = (props: { title: string; detail?: string; actions: JSX.Element; children: JSX.Element }) => (
  <section class="group/panel @container flex min-h-0 flex-1 flex-col px-4 pt-4 pb-2">
    <div class="mb-3 flex shrink-0 items-center gap-2 pl-2">
      <h2 class="text-xl font-medium text-neutral-100">{props.title}</h2>
      <Show when={props.detail}>
        <span class="text-xl whitespace-nowrap text-neutral-500 tabular-nums">{props.detail}</span>
      </Show>
      <div class="ml-auto flex shrink-0 gap-2">{props.actions}</div>
    </div>
    {props.children}
  </section>
);

export const PageButton = (props: { icon: IconShape; label: string; disabled?: boolean; onClick: () => void }) => (
  <button type="button" disabled={props.disabled} onClick={() => props.onClick()} class={cn(BUTTON, "gap-2")}>
    <Icon icon={props.icon} />
    {props.label}
  </button>
);
