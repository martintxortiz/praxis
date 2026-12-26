"use client";

import { Channels, ExpandAll, IotConnect, Settings, ViewNext, type CarbonIconType } from "@carbon/icons-react";
import { usePathname } from "next/navigation";
import { Suspense, useEffect, useState, type ReactNode } from "react";
import { IconButton } from "@/components/ui/icon-button";
import { ResizablePanel } from "@/components/ui/resizable-panel";
import { cn } from "@/lib/cn";
import { parseItemPath, type SidebarTab } from "@/lib/routes";
import { writeStored } from "@/lib/storage";
import { useStored } from "@/lib/use-stored";
import { SIDEBAR_OPEN_KEY, SIDEBAR_WIDTH } from "./sidebar-storage";

const TABS: readonly { readonly id: SidebarTab; readonly label: string; readonly icon: CarbonIconType }[] = [
  { id: "explorer", label: "Explorer", icon: ExpandAll },
  { id: "channels", label: "Channels", icon: Channels },
  { id: "runs", label: "Runs", icon: ViewNext },
  { id: "devices", label: "Devices", icon: IotConnect },
];

interface Choice {
  readonly tab: SidebarTab;
  /** The page it was chosen on. Opening another page shows the tab that page belongs to. */
  readonly path: string;
}

/** The activity bar on the far left, and the panel it switches. */
export function Sidebar({ panels }: { panels: Record<SidebarTab, ReactNode> }) {
  const [choice, setChoice] = useState<Choice>({ tab: "explorer", path: "" });
  const props = { panels, choice, setChoice };
  // While a page is being prerendered its address is not known yet, so no tab is active.
  return (
    <Suspense fallback={<SidebarParts {...props} path={null} />}>
      <CurrentSidebar {...props} />
    </Suspense>
  );
}

interface SidebarProps {
  readonly panels: Record<SidebarTab, ReactNode>;
  readonly choice: Choice;
  readonly setChoice: (choice: Choice) => void;
}

const CurrentSidebar = (props: SidebarProps) => <SidebarParts {...props} path={usePathname()} />;

function SidebarParts({ panels, choice, setChoice, path }: SidebarProps & { path: string | null }) {
  const activeTab = path === null ? null : choice.path === path ? choice.tab : (parseItemPath(path)?.tab ?? choice.tab);
  const stored = useStored(SIDEBAR_OPEN_KEY, (raw) => raw !== false);
  const isOpen = stored ?? true;

  // The script in app/layout.tsx sets this attribute before the first paint. After that it is kept up to date here.
  useEffect(() => {
    if (stored !== null) document.documentElement.dataset.sidebarClosed = String(!stored);
  }, [stored]);

  const chooseTab = (tab: SidebarTab) => {
    const closes = isOpen && tab === activeTab;
    writeStored(SIDEBAR_OPEN_KEY, !closes);
    if (!closes) setChoice({ tab, path: path ?? "" });
  };

  return (
    <>
      <nav aria-label="Primary" className="flex w-9 shrink-0 flex-col items-center justify-between border-r border-line py-1">
        <div className="flex flex-col items-center gap-0.5">
          {TABS.map(({ id, label, icon }) => (
            <IconButton key={id} data-activity-tab="" icon={icon} label={label} active={isOpen && id === activeTab} onClick={() => chooseTab(id)} />
          ))}
        </div>
        {/* TODO: settings do nothing yet. */}
        <IconButton icon={Settings} label="Settings" disabled />
      </nav>
      <ResizablePanel label="Sidebar" side="left" width={SIDEBAR_WIDTH} maxWidth="calc(100% - 232px)" data-sidebar="">
        {path !== null &&
          TABS.map(({ id, label }) => (
            <div key={id} role="region" aria-label={label} className={cn("min-h-0 flex-1 flex-col", id === activeTab ? "flex" : "hidden")}>
              {panels[id]}
            </div>
          ))}
      </ResizablePanel>
    </>
  );
}
