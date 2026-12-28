import type { JSX } from "@solidjs/web";
import { createSignal, For } from "solid-js";
import { IconButton } from "@/components/ui/icon-button";
import type { IconShape } from "@/components/ui/icon";
import { ChannelsIcon, ExpandAllIcon, IotConnectIcon, SettingsIcon, ViewNextIcon } from "@/components/ui/icons";
import { ResizablePanel, type PanelSize } from "@/components/ui/resizable-panel";
import { cn } from "@/lib/cn";
import { createStored } from "@/lib/follow";
import { currentPath } from "@/lib/router";
import { parseItemPath, type SidebarTab } from "@/lib/routes";
import { writeStored } from "@/lib/storage";

const TABS: readonly { readonly id: SidebarTab; readonly label: string; readonly icon: IconShape }[] = [
  { id: "explorer", label: "Explorer", icon: ExpandAllIcon },
  { id: "channels", label: "Channels", icon: ChannelsIcon },
  { id: "runs", label: "Runs", icon: ViewNextIcon },
  { id: "devices", label: "Devices", icon: IotConnectIcon },
];

const OPEN_KEY = "praxis:sidebar-open";
const WIDTH: PanelSize = { storageKey: "praxis:sidebar-width", initial: 300, min: 180, max: 600 };

/** The activity bar on the far left, and the panel it switches. */
export function Sidebar(props: { panels: Record<SidebarTab, () => JSX.Element> }) {
  /** Opening another page shows the tab that page belongs to. */
  const [activeTab, setActiveTab] = createSignal<SidebarTab>((previous) => parseItemPath(currentPath())?.tab ?? previous ?? "explorer");
  const isOpen = createStored(OPEN_KEY, (raw) => raw !== false);

  const chooseTab = (tab: SidebarTab) => {
    writeStored(OPEN_KEY, !(isOpen() && tab === activeTab()));
    setActiveTab(tab);
  };

  return (
    <>
      <nav aria-label="Primary" class="flex w-9 shrink-0 flex-col items-center justify-between border-r border-line py-1">
        <div class="flex flex-col items-center gap-0.5">
          <For each={TABS}>
            {({ id, label, icon }) => (
              <IconButton data-activity-tab="" icon={icon} label={label} active={isOpen() && id === activeTab()} onClick={() => chooseTab(id)} />
            )}
          </For>
        </div>
        <IconButton icon={SettingsIcon} label="Settings" disabled />
      </nav>
      <ResizablePanel label="Sidebar" side="left" size={WIDTH} maxSize="calc(100% - 232px)" hidden={!isOpen()}>
        <For each={TABS}>
          {({ id, label }) => (
            <div role="region" aria-label={label} class={cn("min-h-0 flex-1 flex-col", id === activeTab() ? "flex" : "hidden")}>
              {props.panels[id]()}
            </div>
          )}
        </For>
      </ResizablePanel>
    </>
  );
}
