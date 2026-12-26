import { Suspense } from "react";
import { BUTTON } from "@/components/ui/styles";
import { Toaster } from "@/components/ui/toast";
import { LiveTelemetryConfig } from "@/features/channels/live-config";
import { getNodes } from "@/features/nodes/api";
import { NodeTreePanel } from "@/features/nodes/node-tree-panel";
import { NodesProvider } from "@/features/nodes/nodes-context";
import { RunTree } from "@/features/runs/run-tree";
import { Header } from "@/features/shell/header";
import { Sidebar } from "@/features/shell/sidebar";
import { TelemetryToasts } from "@/features/shell/telemetry-toasts";
import { cn } from "@/lib/cn";

export default function DashboardLayout({ children }: LayoutProps<"/dashboard">) {
  return (
    <NodesProvider promises={{ Workspaces: getNodes("Workspaces"), Channels: getNodes("Channels"), Devices: getNodes("Devices") }}>
      <Suspense fallback={null}>
        <LiveTelemetryConfig />
      </Suspense>
      <div className="flex h-screen w-full flex-col overflow-hidden bg-surface text-white">
        {/* Only visible while it has the keyboard focus. */}
        <a href="#content" className={cn(BUTTON, "fixed top-1 left-10 z-60 not-focus:sr-only")}>
          Skip to content
        </a>
        <Header />
        <div className="flex min-h-0 flex-1">
          <Sidebar
            panels={{
              explorer: <NodeTreePanel tree="Workspaces" />,
              channels: <NodeTreePanel tree="Channels" />,
              runs: <RunTree />,
              devices: <NodeTreePanel tree="Devices" />,
            }}
          />
          <div id="content" tabIndex={-1} className="flex min-h-0 min-w-0 flex-1 outline-none">
            {children}
          </div>
        </div>
      </div>
      <Toaster />
      <TelemetryToasts />
    </NodesProvider>
  );
}
