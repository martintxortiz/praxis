import { Channels, ExpandAll, IotConnect, Settings, ViewNext, type CarbonIconType } from "@carbon/icons-react";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { IconButton } from "@/components/ui/icon-button";
import { ResizablePanel, type PanelSize } from "@/components/ui/resizable-panel";
import { cn } from "@/lib/cn";
import { currentPath, onNavigate } from "@/lib/router";
import { parseItemPath, type SidebarTab } from "@/lib/routes";
import { writeStored } from "@/lib/storage";
import { useStored } from "@/lib/use-stored";

const TABS: readonly { readonly id: SidebarTab; readonly label: string; readonly icon: CarbonIconType }[] = [
  { id: "explorer", label: "Explorer", icon: ExpandAll },
  { id: "channels", label: "Channels", icon: Channels },
  { id: "runs", label: "Runs", icon: ViewNext },
  { id: "devices", label: "Devices", icon: IotConnect },
];

const OPEN_KEY = "praxis:sidebar-open";
const WIDTH: PanelSize = { storageKey: "praxis:sidebar-width", initial: 300, min: 180, max: 600 };

/** The activity bar on the far left, and the panel it switches. */
export function Sidebar({ panels }: { panels: Record<SidebarTab, ReactNode> }) {
  const path = useSyncExternalStore(onNavigate, currentPath);
  /** The tab, and the page it was chosen on. Opening another page shows the tab that page belongs to. */
  const [choice, setChoice] = useState<{ readonly tab: SidebarTab; readonly path: string }>({ tab: "explorer", path: "" });
  const activeTab = choice.path === path ? choice.tab : (parseItemPath(path)?.tab ?? choice.tab);
  const isOpen = useStored(OPEN_KEY, (raw) => raw !== false);

  const chooseTab = (tab: SidebarTab) => {
    const closes = isOpen && tab === activeTab;
    writeStored(OPEN_KEY, !closes);
    if (!closes) setChoice({ tab, path });
  };

  return (
    <>
      <nav aria-label="Primary" className="flex w-9 shrink-0 flex-col items-center justify-between border-r border-line py-1">
        <div className="flex flex-col items-center gap-0.5">
          {TABS.map(({ id, label, icon }) => (
            <IconButton key={id} data-activity-tab="" icon={icon} label={label} active={isOpen && id === activeTab} onClick={() => chooseTab(id)} />
          ))}
        </div>
        <IconButton icon={Settings} label="Settings" disabled />
      </nav>
      <ResizablePanel label="Sidebar" side="left" size={WIDTH} maxSize="calc(100% - 232px)" hidden={!isOpen}>
        {TABS.map(({ id, label }) => (
          <div key={id} role="region" aria-label={label} className={cn("min-h-0 flex-1 flex-col", id === activeTab ? "flex" : "hidden")}>
            {panels[id]}
          </div>
        ))}
      </ResizablePanel>
    </>
  );
}
