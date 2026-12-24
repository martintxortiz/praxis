"use client";

import type { CarbonIconType } from "@carbon/icons-react";
import { CircularDots } from "loading-dev";
import { usePathname } from "next/navigation";
import { use, useLayoutEffect } from "react";
import { cn } from "@/lib/cn";
import { findDeviceSpec, findLeafNode, parseDashboardRoute } from "@/lib/nodes";
import { CHANNEL_ICONS, DEVICE_ICONS, WORKSPACE_ICONS } from "./config";
import { useDashboard } from "./dashboard-provider";

const DEFAULT_TITLE = "Praxis";

type ResolvedHeaderItem = {
  id: string;
  name: string;
  icon: CarbonIconType;
  mono?: boolean;
};

export function ActiveItemTitle() {
  const { workspacesPromise, channelsPromise, pendingNodeIds } = useDashboard();
  const route = parseDashboardRoute(usePathname());

  let item: ResolvedHeaderItem | null = null;
  if (route?.tab === "devices") {
    const device = findDeviceSpec(route.id);
    if (device) item = { id: device.id, name: device.name, icon: DEVICE_ICONS[device.kind] };
  } else if (route?.tab === "explorer") {
    const node = findLeafNode(use(workspacesPromise), route.id);
    if (node) item = { id: node.id, name: node.name, icon: WORKSPACE_ICONS[node.type] };
  } else if (route?.tab === "channels") {
    const node = findLeafNode(use(channelsPromise), route.id);
    if (node) item = { id: node.id, name: node.name, icon: CHANNEL_ICONS[node.type], mono: true };
  }

  const pageTitle = item?.name ?? DEFAULT_TITLE;
  useLayoutEffect(() => {
    const syncTitle = () => {
      if (document.title !== pageTitle) document.title = pageTitle;
    };
    syncTitle();
    const observer = new MutationObserver(syncTitle);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [pageTitle]);

  if (!item) return null;

  const Icon = item.icon;
  return (
    <div className="flex min-w-0 items-center gap-2 pl-[9px]">
      {pendingNodeIds.has(item.id) ? (
        <CircularDots size={16} className="shrink-0 text-neutral-400" />
      ) : (
        <Icon size={16} aria-hidden="true" className="shrink-0 text-neutral-400" />
      )}
      <h1 className={cn("truncate text-[13px] text-neutral-200", item.mono && "font-mono")}>
        {item.name}
      </h1>
    </div>
  );
}
