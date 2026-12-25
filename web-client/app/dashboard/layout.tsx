import { ActivityBar } from "@/components/dashboard/activity-bar";
import { DashboardProvider } from "@/components/dashboard/dashboard-provider";
import { DashboardHeader } from "@/components/dashboard/header";
import { RightPanel, RightRail } from "@/components/dashboard/right-rail";
import { DashboardSidebar } from "@/components/dashboard/sidebar";
import { NodeTreePanel, StaticTreePanel } from "@/components/dashboard/sidebar-loaders";
import { getNodes } from "@/lib/praxis-api";

export default function DashboardLayout({ children }: LayoutProps<"/dashboard">) {
  const workspacesPromise = getNodes("Workspaces");
  const channelsPromise = getNodes("Channels");

  return (
    <DashboardProvider
      workspacesPromise={workspacesPromise}
      channelsPromise={channelsPromise}
    >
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
          <div className="relative flex min-h-0 min-w-0 flex-1">
            <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-auto">
              {children}
            </main>
            <RightPanel />
          </div>
          <RightRail />
        </div>
      </div>
    </DashboardProvider>
  );
}
