import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, Errored, lazy, Loading, Show } from "solid-js";
import { PageFrame } from "@/components/page-frame";
import { ErrorMessage } from "@/components/ui/error-message";
import { BUTTON } from "@/components/ui/styles";
import { Toaster } from "@/components/ui/toast";
import { SETTINGS_PAGES, SettingsPanel } from "@/features/auth/settings-panel";
import { EventBar } from "@/features/events/event-bar";
import { NodeTree } from "@/features/nodes/node-tree";
import { RunTree } from "@/features/runs/run-tree";
import { Header } from "@/features/shell/header";
import { Sidebar } from "@/features/shell/sidebar";
import { announceTelemetryProblems } from "@/features/shell/telemetry-toasts";
import { cn } from "@/lib/cn";
import { currentPath } from "@/lib/router";
import { HOME, TOAST_TEST, parseItemPath } from "@/lib/routes";
import { WorkspacePage } from "./workspace";

const ToastGallery = import.meta.env.DEV ? lazy(() => import("./toast-gallery").then((m) => ({ default: m.Gallery }))) : PageFrame;

/** The page of every address except the login, or null when there is none. */
function pageAt(path: string): (() => JSX.Element) | null {
  const item = parseItemPath(path);
  if (item?.tab === "explorer") return () => <WorkspacePage id={item.id} />;
  if (item?.tab === "settings") return SETTINGS_PAGES.find(({ id }) => id === item.id)?.page ?? null;
  // Empty pages. Channels and devices are shown in the sidebar, and channels on workspaces.
  if (path === HOME || item?.tab === "channels" || item?.tab === "devices") return () => <PageFrame />;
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

announceTelemetryProblems();

/** A page with the frame around it: header, sidebar and event bar. The frame stays while the page changes. */
export function Dashboard() {
  const page = createMemo(() => pageAt(currentPath()));
  return (
    <Contained fallback={(retry) => <FullPage text="Praxis stopped working because of an error" onRetry={retry} />}>
      <Show when={page()} fallback={<FullPage text="Page not found" />}>
        <div class="flex h-screen w-full flex-col overflow-hidden bg-surface text-white">
          {/* Only visible while it has the keyboard focus. */}
          <a href="#content" class={cn(BUTTON, "fixed top-1 left-10 z-60 not-focus:sr-only")}>
            Skip to content
          </a>
          <Header />
          <div class="flex min-h-0 flex-1">
            <Sidebar
              panels={{
                explorer: () => <NodeTree treeName="Workspaces" />,
                channels: () => <NodeTree treeName="Channels" />,
                runs: () => <RunTree />,
                devices: () => <NodeTree treeName="Devices" />,
                settings: () => <SettingsPanel />,
              }}
            />
            <div id="content" tabindex={-1} class="flex min-h-0 min-w-0 flex-1 outline-none">
              <Show when={page()} keyed>
                {(render) => (
                  <Contained
                    fallback={(retry) => (
                      <PageFrame>
                        <ErrorMessage text="This page stopped working because of an error" onRetry={retry} />
                      </PageFrame>
                    )}
                  >
                    {render()}
                  </Contained>
                )}
              </Show>
            </div>
          </div>
          <EventBar />
        </div>
        <Toaster />
      </Show>
    </Contained>
  );
}

export const FullPage = (props: { text: string; onRetry?: () => void }) => (
  <main class="flex h-screen">
    <ErrorMessage text={props.text} onRetry={props.onRetry} />
  </main>
);

/** The fallback takes the place of what crashed. Everything around it keeps working. */
function Contained(props: { fallback: (retry: () => void) => JSX.Element; children: JSX.Element }) {
  // Retrying makes everything inside again. The reset of `Errored` would keep the state that led to the crash.
  const [attempt, setAttempt] = createSignal(1);
  return (
    <Show when={attempt()} keyed>
      <Errored
        fallback={(error) => {
          console.error(error());
          return props.fallback(() => setAttempt((count) => count + 1));
        }}
      >
        {props.children}
      </Errored>
    </Show>
  );
}
