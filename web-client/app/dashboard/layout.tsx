import { ActivityBar } from "@/components/dashboard/activity-bar";
import { DashboardProvider } from "@/components/dashboard/dashboard-provider";
import { DashboardHeader } from "@/components/dashboard/header";
import { RightRail } from "@/components/dashboard/right-rail";
import { DashboardSidebar } from "@/components/dashboard/sidebar";
import {
  NodeTreePanel,
  StaticTreePanel,
} from "@/components/dashboard/sidebar-loaders";

export default function DashboardLayout({ children }: LayoutProps<"/dashboard">) {
  return (
    <DashboardProvider>
      <div className="flex h-screen w-full flex-col overflow-hidden bg-surface text-white">
        <DashboardHeader />

        <div className="flex min-h-0 flex-1">
          <ActivityBar />
          <DashboardSidebar
            panels={{
              explorer: <NodeTreePanel tree="Workspaces" />,
              channels: <NodeTreePanel tree="Channels" />,
              runs: <StaticTreePanel tab="runs" />,
              devices: <StaticTreePanel tab="devices" />,
            }}
          />
          <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-auto">
            {children}
          </main>
          <RightRail />
        </div>
      </div>
    </DashboardProvider>
  );
}
