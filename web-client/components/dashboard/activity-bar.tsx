"use client";

import { Settings } from "@carbon/icons-react";
import { IconButton } from "@/components/ui/icon-button";
import { SIDEBAR_TABS } from "@/lib/dashboard-data";
import { useDashboard } from "./dashboard-provider";

export function ActivityBar() {
  const { activeTab, sidebarOpen, selectTab } = useDashboard();

  return (
    <nav
      aria-label="Primary"
      className="flex w-9 shrink-0 flex-col items-center justify-between border-r border-line py-1"
    >
      <div className="flex flex-col items-center gap-0.5">
        {SIDEBAR_TABS.map(({ id, label, icon }) => (
          <IconButton
            key={id}
            data-activity-tab=""
            icon={icon}
            label={label}
            active={sidebarOpen && activeTab === id}
            onClick={() => selectTab(id)}
          />
        ))}
      </div>

      <IconButton icon={Settings} label="Settings" />
    </nav>
  );
}
