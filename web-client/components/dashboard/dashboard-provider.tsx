"use client";

import { usePathname } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { parseDashboardRoute, type SidebarTab } from "@/lib/nodes";
import { SIDEBAR_OPEN_KEY } from "@/lib/preferences";
import { useLocalStorage } from "@/lib/client-prefs";

type ManualTab = { path: string; tab: SidebarTab };

type DashboardContextValue = {
  sidebarOpen: boolean;
  manualTab: ManualTab | null;
  lastTab: SidebarTab;
  selectTab: (tab: SidebarTab, pathname: string, currentTab: SidebarTab) => void;
  pendingNodeIds: ReadonlySet<string>;
  addPendingNodes: (ids: readonly string[]) => void;
  removePendingNodes: (ids: readonly string[]) => void;
};

const DashboardContext = createContext<DashboardContextValue | null>(null);

function syncSidebarClosedAttr(open: boolean) {
  if (open) {
    delete document.documentElement.dataset.sidebarClosed;
  } else {
    document.documentElement.dataset.sidebarClosed = "true";
  }
}

export function DashboardProvider({ children }: { children: ReactNode }) {
  const [manualTab, setManualTab] = useState<ManualTab | null>(null);
  const [lastTab, setLastTab] = useState<SidebarTab>("explorer");
  const [pendingCounts, setPendingCounts] = useState<ReadonlyMap<string, number>>(
    () => new Map(),
  );
  const [sidebarOpen, saveOpen] = useLocalStorage<boolean>(
    SIDEBAR_OPEN_KEY,
    true,
  );

  const pendingNodeIds = useMemo(
    () => new Set(pendingCounts.keys()),
    [pendingCounts],
  );

  const addPendingNodes = useCallback((ids: readonly string[]) => {
    if (ids.length === 0) return;
    setPendingCounts((prev) => {
      const next = new Map(prev);
      for (const id of ids) next.set(id, (next.get(id) ?? 0) + 1);
      return next;
    });
  }, []);

  const removePendingNodes = useCallback((ids: readonly string[]) => {
    if (ids.length === 0) return;
    setPendingCounts((prev) => {
      let changed = false;
      const next = new Map(prev);
      for (const id of ids) {
        const count = next.get(id);
        if (count === undefined) continue;
        changed = true;
        if (count <= 1) next.delete(id);
        else next.set(id, count - 1);
      }
      return changed ? next : prev;
    });
  }, []);

  useEffect(() => {
    syncSidebarClosedAttr(sidebarOpen);
  }, [sidebarOpen]);

  const setSidebarOpen = useCallback(
    (open: boolean) => {
      syncSidebarClosedAttr(open);
      saveOpen(open);
    },
    [saveOpen],
  );

  const selectTab = useCallback(
    (tab: SidebarTab, pathname: string, currentTab: SidebarTab) => {
      if (sidebarOpen && currentTab === tab) {
        setSidebarOpen(false);
        return;
      }
      setManualTab({ path: pathname, tab });
      setLastTab(tab);
      setSidebarOpen(true);
    },
    [setSidebarOpen, sidebarOpen],
  );

  const value = useMemo(
    () => ({
      sidebarOpen,
      manualTab,
      lastTab,
      selectTab,
      pendingNodeIds,
      addPendingNodes,
      removePendingNodes,
    }),
    [
      sidebarOpen,
      manualTab,
      lastTab,
      selectTab,
      pendingNodeIds,
      addPendingNodes,
      removePendingNodes,
    ],
  );

  return <DashboardContext value={value}>{children}</DashboardContext>;
}

export function useDashboard() {
  const context = useContext(DashboardContext);
  if (!context) {
    throw new Error("useDashboard must be used inside <DashboardProvider>");
  }
  return context;
}

/** Derives the active sidebar tab directly from the route or explicit user selection. */
export function useActiveTab(): SidebarTab {
  const pathname = usePathname();
  const { manualTab, lastTab } = useDashboard();
  if (manualTab && manualTab.path === pathname) return manualTab.tab;
  return parseDashboardRoute(pathname)?.tab ?? lastTab;
}
