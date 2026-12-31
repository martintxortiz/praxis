import type { JSX } from "@solidjs/web";
import { createMemo, lazy, Loading, Show } from "solid-js";
import { Contained, ContainedPage, PageFrame } from "@/components/page-frame";
import { ShortcutsDialog } from "@/components/shortcuts";
import { buildTree } from "@/components/tree/tree";
import { TreeView } from "@/components/tree/tree-view";
import { ErrorMessage } from "@/components/ui/status";
import { BUTTON } from "@/components/ui/styles";
import { closeToast, showToast, Toaster } from "@/components/ui/toast";
import { SETTINGS_PAGES, SettingsPanel } from "@/features/auth/settings-panel";
import { channelHistory } from "@/features/channels/history";
import { telemetry } from "@/features/channels/telemetry";
import { EventBar } from "@/features/events/event-bar";
import { NodeTree } from "@/features/nodes/node-tree";
import { refreshNodes } from "@/features/nodes/nodes";
import { Header } from "@/features/shell/header";
import { Sidebar } from "@/features/shell/sidebar";
import { request } from "@/lib/api";
import { cn } from "@/lib/cn";
import { currentPath } from "@/lib/router";
import { HOME, TOAST_TEST, parseItemPath } from "@/lib/routes";
import { WorkspacePage } from "./workspace";

const ToastGallery = import.meta.env.DEV ? lazy(() => import("./toast-gallery").then((m) => ({ default: m.Gallery }))) : PageFrame;

// One page shows every workspace, so that it can keep the last one until the next is loaded.
const Workspaces = () => <WorkspacePage />;
const Empty = () => <PageFrame />;
const NO_RUNS = buildTree([]);
const CONNECTION_TOAST_ID = "live-connection";

function pageAt(path: string): (() => JSX.Element) | null {
  const item = parseItemPath(path);
  if (item?.tab === "explorer") return Workspaces;
  if (item?.tab === "settings") return SETTINGS_PAGES.find(({ id }) => id === item.id)?.page ?? null;
  if (path === HOME || item?.tab === "channels" || item?.tab === "devices") return Empty;
  if (import.meta.env.DEV && path === TOAST_TEST) {
    return () => (
      <PageFrame>
        <Loading>
          <ToastGallery />
        </Loading>
      </PageFrame>
    );
  }
  return null;
}

let hasStarted = false;

function announceTelemetryProblems() {
  let isConnectionLost = false;
  telemetry.onStateChange(() => {
    const state = telemetry.state();
    if (state === "disconnected") void request("/session");
    if (state === "disconnected" && !isConnectionLost) {
      isConnectionLost = true;
      showToast({
        id: CONNECTION_TOAST_ID,
        type: "error",
        text: "No live connection to the Praxis API. Values are not updated until it is back.",
        stays: true,
      });
    } else if (state === "connected" && isConnectionLost) {
      isConnectionLost = false;
      closeToast(CONNECTION_TOAST_ID);
    }
  });
  channelHistory.onFailure(() => showToast({ type: "warning", text: "Couldn’t load recorded values. Charts may only show new ones." }));
}

export function Dashboard() {
  if (!hasStarted) {
    hasStarted = true;
    announceTelemetryProblems();
    void refreshNodes();
  }
  const page = createMemo(() => pageAt(currentPath()));
  return (
    <Contained fallback={(retry) => <FullPage text="Praxis stopped working because of an error" onRetry={retry} />}>
      <Show when={page()} fallback={<FullPage text="Page not found" />}>
        <div class="flex h-screen w-full flex-col overflow-hidden bg-surface text-neutral-50">
          <a href="#content" class={cn(BUTTON, "fixed top-1 left-10 z-60 not-focus:sr-only")}>
            Skip to content
          </a>
          <Header />
          <div class="flex min-h-0 flex-1">
            <Sidebar
              panels={{
                explorer: () => <NodeTree treeName="Workspaces" />,
                channels: () => <NodeTree treeName="Channels" />,
                runs: () => <TreeView label="Runs" tree={NO_RUNS} />,
                devices: () => <NodeTree treeName="Devices" />,
                settings: () => <SettingsPanel />,
              }}
            />
            <div
              id="content"
              tabindex={-1}
              class="flex min-h-0 min-w-0 flex-1 outline-none has-data-[side=right]:min-w-[min(516px,calc(100%-216px))]"
            >
              <Show when={page()} keyed>
                {(render) => <ContainedPage>{render()}</ContainedPage>}
              </Show>
            </div>
          </div>
          <EventBar />
        </div>
        <ShortcutsDialog />
        <Toaster />
      </Show>
    </Contained>
  );
}

export const FullPage = (props: { text: string; onRetry?: () => void }) => (
  <main class="flex h-screen">
    <ErrorMessage text={props.text} onRetry={props.onRetry} isHeading />
  </main>
);
