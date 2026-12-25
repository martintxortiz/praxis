import type { PanelWidth } from "@/components/ui/resizable-panel";

export const SIDEBAR_OPEN_KEY = "praxis:sidebar-open";
export const SIDEBAR_WIDTH: PanelWidth = { storageKey: "praxis:sidebar-width", initial: 300, min: 180, max: 600 };

/**
 * Runs in the browser before the first paint. The server does not know how the user left the sidebar,
 * so without this it would jump into place after the page has loaded.
 */
export const SIDEBAR_SCRIPT = `try {
  const root = document.documentElement;
  const width = JSON.parse(localStorage.getItem("${SIDEBAR_WIDTH.storageKey}"));
  if (width > 0) root.style.setProperty("--panel-width", Math.min(${SIDEBAR_WIDTH.max}, Math.max(${SIDEBAR_WIDTH.min}, width)) + "px");
  if (localStorage.getItem("${SIDEBAR_OPEN_KEY}") === "false") root.dataset.sidebarClosed = "true";
} catch {}`;
