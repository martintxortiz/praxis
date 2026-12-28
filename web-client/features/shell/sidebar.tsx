import type { JSX } from "@solidjs/web";
import { createSignal, For } from "solid-js";
import { IconButton } from "@/components/ui/icon-button";
import type { IconShape } from "@/components/ui/icon";
import { ChannelsIcon, ExpandAllIcon, IotConnectIcon, SettingsIcon, ViewNextIcon } from "@/components/ui/icons";
import { ResizablePanel, type PanelSize } from "@/components/ui/resizable-panel";
import { cn } from "@/lib/cn";
import { createStored } from "@/lib/follow";
import { currentPath, navigate } from "@/lib/router";
import { parseItemPath, SETTINGS, type SidebarTab } from "@/lib/routes";
import { writeStored } from "@/lib/storage";

const TABS: readonly { readonly id: SidebarTab; readonly label: string; readonly icon: IconShape }[] = [
  { id: "explorer", label: "Explorer", icon: ExpandAllIcon },
  { id: "channels", label: "Channels", icon: ChannelsIcon },
  { id: "runs", label: "Runs", icon: ViewNextIcon },
  { id: "devices", label: "Devices", icon: IotConnectIcon },
  { id: "settings", label: "Settings", icon: SettingsIcon },
];

const OPEN_KEY = "praxis:sidebar-open";
const WIDTH: PanelSize = { storageKey: "praxis:sidebar-width", initial: 300, min: 180, max: 600 };

/** The activity bar on the far left, and the panel it switches. */
export function Sidebar(props: { panels: Record<SidebarTab, () => JSX.Element> }) {
  const pageTab = () => parseItemPath(currentPath())?.tab;
  /** Opening another page shows the tab that page belongs to. The settings do not stay open on a page without a tab. */
  const [activeTab, setActiveTab] = createSignal<SidebarTab>(
    (previous) => pageTab() ?? (previous === undefined || previous === "settings" ? "explorer" : previous),
  );
  const isOpen = createStored(OPEN_KEY, (raw) => raw !== false);

  const chooseTab = (tab: SidebarTab) => {
    writeStored(OPEN_KEY, !(isOpen() && tab === activeTab()));
    setActiveTab(tab);
    if (tab === "settings" && pageTab() !== "settings") navigate(SETTINGS);
  };
  const TabButton = (tab: (typeof TABS)[number]) => (
    <IconButton
      data-activity-tab=""
      icon={tab.icon}
      label={tab.label}
      active={isOpen() && tab.id === activeTab()}
      onClick={() => chooseTab(tab.id)}
    />
  );

  return (
    <>
      <nav aria-label="Primary" class="flex w-9 shrink-0 flex-col items-center justify-between border-r border-line py-1">
        <div class="flex flex-col items-center gap-0.5">
          <For each={TABS.filter(({ id }) => id !== "settings")}>{(tab) => <TabButton {...tab} />}</For>
        </div>
        <For each={TABS.filter(({ id }) => id === "settings")}>{(tab) => <TabButton {...tab} />}</For>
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
