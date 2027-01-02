import { DropdownMenu } from "@kobalte/core/dropdown-menu";
import type { JSX } from "@solidjs/web";
import { createSignal, Errored, Show } from "solid-js";
import { Icon, type IconShape } from "@/components/ui/icon";
import { IconButton } from "@/components/ui/icon-button";
import { KeyboardIcon, OverflowMenuHorizontalIcon } from "@/components/ui/icons";
import { MenuItem, MenuPopup } from "@/components/ui/menu";
import { ResizablePanel, type PanelSize } from "@/components/ui/resizable-panel";
import { ErrorMessage } from "@/components/ui/status";
import { BUTTON } from "@/components/ui/styles";
import { cn } from "@/lib/cn";
import { showShortcuts } from "./shortcuts";

export function Contained(props: { fallback: (retry: () => void) => JSX.Element; children: JSX.Element }) {
  const [attempt, setAttempt] = createSignal(1);
  return (
    <Show when={attempt()} keyed>
      <Errored
        fallback={(error) => {
          console.error(error());
          return props.fallback(() => setAttempt((count) => count + 1));
        }}
      >
        {props.children}
      </Errored>
    </Show>
  );
}

export const ContainedPage = (props: { children: JSX.Element }) => (
  <Contained
    fallback={(retry) => (
      <PageFrame>
        <ErrorMessage text="This page stopped working because of an error" onRetry={retry} />
      </PageFrame>
    )}
  >
    {props.children}
  </Contained>
);

interface OpenedPanel {
  readonly itemIds: readonly string[];
  readonly render: () => JSX.Element;
}

const [openedPanel, setOpenedPanel] = createSignal<OpenedPanel | null>(null);

// An opened panel takes the place of the side panel of the page, on every page, until it is closed.
export const openSidePanel = (panel: OpenedPanel) => void setOpenedPanel(panel);
export const closeSidePanel = () => void setOpenedPanel(null);
export const openedItemIds = () => openedPanel()?.itemIds ?? [];

const PANEL_WIDTH: PanelSize = { storageKey: "praxis:assets-panel-width", initial: 400, min: 320, max: 720 };

export const RightPanel = (props: { label: string; onClose: () => void; children: JSX.Element }) => (
  <ResizablePanel label={props.label} side="right" size={PANEL_WIDTH} maxSize="calc(100% - 160px)" onClose={props.onClose}>
    {props.children}
  </ResizablePanel>
);

export const PageFrame = (props: { children?: JSX.Element; sidePanel?: JSX.Element; railButtons?: JSX.Element; menuItems?: JSX.Element }) => (
  <>
    <div class="relative flex min-h-0 min-w-0 flex-1">
      <main class="flex min-h-0 min-w-0 flex-1 flex-col overflow-auto">{props.children}</main>
      <Show when={openedPanel()} keyed fallback={props.sidePanel}>
        {(panel) => panel.render()}
      </Show>
    </div>
    <aside aria-label="Secondary rail" class="flex w-9 shrink-0 flex-col items-center gap-0.5 border-l border-line py-1">
      <DropdownMenu placement="left-start" gutter={4}>
        <DropdownMenu.Trigger
          as={IconButton}
          icon={OverflowMenuHorizontalIcon}
          label="More options"
          class="data-[expanded]:bg-surface-active data-[expanded]:text-neutral-100"
        />
        <MenuPopup class="min-w-50">
          {props.menuItems}
          <MenuItem icon={KeyboardIcon} label="Keyboard shortcuts" shortcut="?" onSelect={showShortcuts} />
        </MenuPopup>
      </DropdownMenu>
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
