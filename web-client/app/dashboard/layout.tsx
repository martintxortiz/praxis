import { Suspense } from "react";
import { Toaster } from "@/components/ui/toast";
import { LiveTelemetryConfig } from "@/features/channels/live-config";
import { DeviceTreePanel } from "@/features/devices/device-tree-panel";
import { getNodes } from "@/features/nodes/api";
import { NodeTreePanel } from "@/features/nodes/node-tree-panel";
import { NodesProvider } from "@/features/nodes/nodes-context";
import { RunTree } from "@/features/runs/run-tree";
import { Header } from "@/features/shell/header";
import { Sidebar } from "@/features/shell/sidebar";

export default function DashboardLayout({ children }: LayoutProps<"/dashboard">) {
  return (
    <NodesProvider promises={{ Workspaces: getNodes("Workspaces"), Channels: getNodes("Channels") }}>
      <Suspense fallback={null}>
        <LiveTelemetryConfig />
      </Suspense>
      <div className="flex h-screen w-full flex-col overflow-hidden bg-surface text-white">
        <Header />
        <div className="flex min-h-0 flex-1">
          <Sidebar
            panels={{
              explorer: <NodeTreePanel tree="Workspaces" />,
              channels: <NodeTreePanel tree="Channels" />,
              runs: <RunTree />,
              devices: <DeviceTreePanel />,
            }}
          />
          {children}
        </div>
      </div>
      <Toaster />
    </NodesProvider>
  );
}
