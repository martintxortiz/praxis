import type { JSX } from "@solidjs/web";
import { createSignal, flush, For, onSettled } from "solid-js";
import { IconButton } from "@/components/ui/icon-button";
import type { IconShape } from "@/components/ui/icon";
import { ChannelsIcon, ExpandAllIcon, IotConnectIcon, SettingsIcon, ViewNextIcon } from "@/components/ui/icons";
import { formatShortcut } from "@/components/ui/menu";
import { ResizablePanel, type PanelSize } from "@/components/ui/resizable-panel";
import { cn } from "@/lib/cn";
import { createStored } from "@/lib/follow";
import { currentPath, navigate } from "@/lib/router";
import { parseItemPath, SETTINGS, type SidebarTab } from "@/lib/routes";
import { writeStored } from "@/lib/storage";

const MAIN_TABS: readonly { readonly id: SidebarTab; readonly label: string; readonly icon: IconShape }[] = [
  { id: "explorer", label: "Explorer", icon: ExpandAllIcon },
  { id: "channels", label: "Channels", icon: ChannelsIcon },
  { id: "runs", label: "Runs", icon: ViewNextIcon },
  { id: "devices", label: "Devices", icon: IotConnectIcon },
];
const SETTINGS_TAB = { id: "settings", label: "Settings", icon: SettingsIcon } as const;
const TABS = [...MAIN_TABS, SETTINGS_TAB] as const;

const OPEN_KEY = "praxis:sidebar-open";
const WIDTH: PanelSize = { storageKey: "praxis:sidebar-width", initial: 300, min: 180, max: 600 };

export function Sidebar(props: { panels: Record<SidebarTab, () => JSX.Element> }) {
  const pageTab = () => parseItemPath(currentPath())?.tab;
  const [activeTab, setActiveTab] = createSignal<SidebarTab>(
    (previous) => pageTab() ?? (previous === undefined || previous === "settings" ? "explorer" : previous),
  );
  const isOpen = createStored(OPEN_KEY, (raw) => raw !== false);

  const setOpen = (isOpen: boolean) => void writeStored(OPEN_KEY, isOpen);

  const regions = new Map<SidebarTab, HTMLElement>();
  const focusSearch = () => {
    setOpen(true);
    flush();
    const field = regions.get(activeTab())?.querySelector("input");
    field?.focus();
    field?.select();
  };

  onSettled(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
      const action = { b: () => setOpen(!isOpen()), k: focusSearch }[e.key.toLowerCase()];
      if (!action || document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      if (!e.repeat) action();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  });

  const chooseTab = (tab: SidebarTab) => {
    setOpen(!(isOpen() && tab === activeTab()));
    setActiveTab(tab);
    if (tab === "settings" && pageTab() !== "settings") navigate(SETTINGS);
  };
  const TabButton = (tab: (typeof TABS)[number]) => (
    <IconButton
      data-activity-tab=""
      icon={tab.icon}
      label={tab.label}
      title={tab.id === activeTab() ? `${tab.label} (${formatShortcut("Ctrl+B")})` : tab.label}
      active={isOpen() && tab.id === activeTab()}
      onClick={() => chooseTab(tab.id)}
    />
  );

  return (
    <>
      <nav aria-label="Primary" class="flex w-9 shrink-0 flex-col items-center justify-between border-r border-line py-1">
        <div class="flex flex-col items-center gap-0.5">
          <For each={MAIN_TABS}>{(tab) => <TabButton {...tab} />}</For>
        </div>
        <TabButton {...SETTINGS_TAB} />
      </nav>
      <ResizablePanel label="Sidebar" side="left" size={WIDTH} maxSize="calc(100% - 232px)" hidden={!isOpen()} onClose={() => setOpen(false)}>
        <For each={TABS}>
          {({ id, label }) => (
            <div
              ref={(element) => regions.set(id, element)}
              role="region"
              aria-label={label}
              class={cn("min-h-0 flex-1 flex-col", id === activeTab() ? "flex" : "hidden")}
            >
              {props.panels[id]()}
            </div>
          )}
        </For>
      </ResizablePanel>
    </>
  );
}
