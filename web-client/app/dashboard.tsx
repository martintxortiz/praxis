import { Component, lazy, Suspense, useSyncExternalStore, type ReactNode } from "react";
import { PageFrame } from "@/components/page-frame";
import { ErrorMessage } from "@/components/ui/error-message";
import { Loading } from "@/components/ui/loading";
import { BUTTON } from "@/components/ui/styles";
import { Toaster } from "@/components/ui/toast";
import { EventBar } from "@/features/events/event-bar";
import { NodeTree } from "@/features/nodes/node-tree";
import { NodesProvider } from "@/features/nodes/nodes-context";
import { RunTree } from "@/features/runs/run-tree";
import { Header } from "@/features/shell/header";
import { Sidebar } from "@/features/shell/sidebar";
import { TelemetryToasts } from "@/features/shell/telemetry-toasts";
import { cn } from "@/lib/cn";
import { currentPath, onNavigate } from "@/lib/router";
import { HOME, TOAST_TEST, parseItemPath } from "@/lib/routes";
import { WorkspacePage } from "./workspace";

const ToastGallery = import.meta.env.DEV ? lazy(() => import("./toast-gallery").then((m) => ({ default: m.Gallery }))) : PageFrame;

/** The page of every address except the login, or null when there is none. */
function pageAt(path: string): ReactNode {
  const item = parseItemPath(path);
  if (item?.tab === "explorer") return <WorkspacePage key={item.id} id={item.id} />;
  // Empty pages. Channels and devices are shown in the sidebar, and channels on workspaces.
  if (path === HOME || item?.tab === "channels" || item?.tab === "devices") return <PageFrame />;
  if (import.meta.env.DEV && path === TOAST_TEST) {
    return (
      <PageFrame>
        <Suspense fallback={<Loading label="Loading test page" />}>
          <ToastGallery />
        </Suspense>
      </PageFrame>
    );
  }
  return null;
}

/** A page with the frame around it: header, sidebar and event bar. The frame stays while the page changes. */
export function Dashboard() {
  const path = useSyncExternalStore(onNavigate, currentPath);
  const page = pageAt(path);
  if (!page) return <FullPage text="Page not found" />;
  return (
    <ErrorBoundary fallback={(retry) => <FullPage text="Praxis stopped working because of an error" onRetry={retry} />}>
      <NodesProvider>
        <div className="flex h-screen w-full flex-col overflow-hidden bg-surface text-white">
          {/* Only visible while it has the keyboard focus. */}
          <a href="#content" className={cn(BUTTON, "fixed top-1 left-10 z-60 not-focus:sr-only")}>
            Skip to content
          </a>
          <Header />
          <div className="flex min-h-0 flex-1">
            <Sidebar
              panels={{
                explorer: <NodeTree treeName="Workspaces" />,
                channels: <NodeTree treeName="Channels" />,
                runs: <RunTree />,
                devices: <NodeTree treeName="Devices" />,
              }}
            />
            <div id="content" tabIndex={-1} className="flex min-h-0 min-w-0 flex-1 outline-none">
              <ErrorBoundary
                key={path}
                fallback={(retry) => (
                  <PageFrame>
                    <ErrorMessage text="This page stopped working because of an error" onRetry={retry} />
                  </PageFrame>
                )}
              >
                {page}
              </ErrorBoundary>
            </div>
          </div>
          <EventBar />
        </div>
        <Toaster />
        <TelemetryToasts />
      </NodesProvider>
    </ErrorBoundary>
  );
}

const FullPage = (props: { text: string; onRetry?: () => void }) => (
  <main className="flex h-screen">
    <ErrorMessage {...props} />
  </main>
);

/** Takes the place of what crashed. Everything around it keeps working. */
class ErrorBoundary extends Component<{ fallback: (retry: () => void) => ReactNode; children: ReactNode }, { hasCrashed: boolean }> {
  state = { hasCrashed: false };
  static getDerivedStateFromError = () => ({ hasCrashed: true });
  render() {
    return this.state.hasCrashed ? this.props.fallback(() => this.setState({ hasCrashed: false })) : this.props.children;
  }
}
