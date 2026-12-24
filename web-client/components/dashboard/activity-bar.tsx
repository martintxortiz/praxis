"use client";

import { Settings } from "@carbon/icons-react";
import { usePathname } from "next/navigation";
import { Suspense } from "react";
import { IconButton } from "@/components/ui/icon-button";
import { SIDEBAR_TABS } from "./config";
import { useActiveTab, useDashboard } from "./dashboard-provider";

function ActivityTabs() {
  const pathname = usePathname();
  const activeTab = useActiveTab();
  const { sidebarOpen, selectTab } = useDashboard();

  return (
    <div className="flex flex-col items-center gap-0.5">
      {SIDEBAR_TABS.map(({ id, label, icon }) => (
        <IconButton
          key={id}
          data-activity-tab=""
          icon={icon}
          label={label}
          active={sidebarOpen && activeTab === id}
          onClick={() => selectTab(id, pathname, activeTab)}
        />
      ))}
    </div>
  );
}

function ActivityTabsFallback() {
  return (
    <div className="flex flex-col items-center gap-0.5">
      {SIDEBAR_TABS.map(({ id, label, icon }) => (
        <IconButton key={id} data-activity-tab="" icon={icon} label={label} />
      ))}
    </div>
  );
}

export function ActivityBar() {
  return (
    <nav
      aria-label="Primary"
      className="flex w-9 shrink-0 flex-col items-center justify-between border-r border-line py-1"
    >
      <Suspense fallback={<ActivityTabsFallback />}>
        <ActivityTabs />
      </Suspense>

      <IconButton icon={Settings} label="Settings" />
    </nav>
  );
}
