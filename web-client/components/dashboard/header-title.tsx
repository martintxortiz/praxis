"use client";

import type { CarbonIconType } from "@carbon/icons-react";
import { CircularDots } from "loading-dev";
import { usePathname } from "next/navigation";
import { use } from "react";
import { cn } from "@/lib/cn";
import {
  findDeviceSpec,
  findLeafNode,
  parseDashboardRoute,
  type ChannelNode,
  type WorkspaceNode,
} from "@/lib/nodes";
import { CHANNEL_ICONS, DEVICE_ICONS, WORKSPACE_ICONS } from "./config";
import { useDashboard } from "./dashboard-provider";

type ResolvedHeaderItem = {
  id: string;
  name: string;
  icon: CarbonIconType;
  mono?: boolean;
};

export function ActiveItemTitle({
  workspacesPromise,
  channelsPromise,
}: {
  workspacesPromise: Promise<WorkspaceNode[] | null>;
  channelsPromise: Promise<ChannelNode[] | null>;
}) {
  const { pendingNodeIds } = useDashboard();
  const route = parseDashboardRoute(usePathname());
  if (!route) return null;

  let item: ResolvedHeaderItem | null = null;
  if (route.tab === "devices") {
    const device = findDeviceSpec(route.id);
    if (device) {
      item = { id: device.id, name: device.name, icon: DEVICE_ICONS[device.kind] };
    }
  } else if (route.tab === "explorer") {
    const node = findLeafNode(use(workspacesPromise), route.id);
    if (node) {
      item = { id: node.id, name: node.name, icon: WORKSPACE_ICONS[node.type] };
    }
  } else if (route.tab === "channels") {
    const node = findLeafNode(use(channelsPromise), route.id);
    if (node) {
      item = {
        id: node.id,
        name: node.name,
        icon: CHANNEL_ICONS[node.type],
        mono: true,
      };
    }
  }

  if (!item) return null;

  const Icon = item.icon;
  const isPending = pendingNodeIds.has(item.id);
  return (
    <div className="flex min-w-0 items-center gap-2 pl-[9px]">
      {isPending ? (
        <CircularDots size={16} className="shrink-0 text-neutral-400" />
      ) : (
        <Icon
          size={16}
          aria-hidden="true"
          className="shrink-0 text-neutral-400"
        />
      )}
      <h1
        className={cn(
          "truncate text-[13px] text-neutral-200",
          item.mono && "font-mono",
        )}
      >
        {item.name}
      </h1>
    </div>
  );
}
