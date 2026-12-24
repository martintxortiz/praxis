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
import { useLocalStorage } from "@/lib/client-prefs";
import {
  adjustRefCounts,
  resolveActiveTab,
  type ChannelNode,
  type SidebarTab,
  type WorkspaceNode,
} from "@/lib/nodes";
import { SIDEBAR_OPEN_KEY } from "@/lib/preferences";

type DashboardContextValue = {
  workspacesPromise: Promise<WorkspaceNode[] | null>;
  channelsPromise: Promise<ChannelNode[] | null>;
  sidebarOpen: boolean;
  manualTab: { path: string; tab: SidebarTab } | null;
  lastTab: SidebarTab;
  selectTab: (tab: SidebarTab, pathname: string, currentTab: SidebarTab) => void;
  editingWorkspaceId: string | null;
  toggleWorkspaceEdit: (workspaceId: string) => void;
  pendingNodeIds: ReadonlySet<string>;
  addPendingNodes: (ids: readonly string[]) => void;
  removePendingNodes: (ids: readonly string[]) => void;
};

const DashboardContext = createContext<DashboardContextValue | null>(null);

function syncSidebarAttr(open: boolean) {
  if (open) delete document.documentElement.dataset.sidebarClosed;
  else document.documentElement.dataset.sidebarClosed = "true";
}

export function DashboardProvider({
  workspacesPromise,
  channelsPromise,
  children,
}: {
  workspacesPromise: Promise<WorkspaceNode[] | null>;
  channelsPromise: Promise<ChannelNode[] | null>;
  children: ReactNode;
}) {
  const [manualTab, setManualTab] = useState<{ path: string; tab: SidebarTab } | null>(null);
  const [lastTab, setLastTab] = useState<SidebarTab>("explorer");
  const [editingWorkspaceId, setEditingWorkspaceId] = useState<string | null>(null);
  const [pendingCounts, setPendingCounts] = useState<ReadonlyMap<string, number>>(() => new Map());
  const [sidebarOpen, saveOpen] = useLocalStorage<boolean>(SIDEBAR_OPEN_KEY, true);

  const pendingNodeIds = useMemo(() => new Set(pendingCounts.keys()), [pendingCounts]);

  const addPendingNodes = useCallback((ids: readonly string[]) => {
    if (ids.length > 0) setPendingCounts((prev) => adjustRefCounts(prev, ids, 1));
  }, []);
  const removePendingNodes = useCallback((ids: readonly string[]) => {
    if (ids.length > 0) setPendingCounts((prev) => adjustRefCounts(prev, ids, -1));
  }, []);

  useEffect(() => {
    syncSidebarAttr(sidebarOpen);
  }, [sidebarOpen]);

  const selectTab = useCallback(
    (tab: SidebarTab, pathname: string, currentTab: SidebarTab) => {
      if (sidebarOpen && currentTab === tab) {
        syncSidebarAttr(false);
        saveOpen(false);
        return;
      }
      setManualTab({ path: pathname, tab });
      setLastTab(tab);
      syncSidebarAttr(true);
      saveOpen(true);
    },
    [saveOpen, sidebarOpen],
  );

  const toggleWorkspaceEdit = useCallback((workspaceId: string) => {
    setEditingWorkspaceId((prev) => (prev === workspaceId ? null : workspaceId));
  }, []);

  const value = useMemo(
    () => ({
      workspacesPromise,
      channelsPromise,
      sidebarOpen,
      manualTab,
      lastTab,
      selectTab,
      editingWorkspaceId,
      toggleWorkspaceEdit,
      pendingNodeIds,
      addPendingNodes,
      removePendingNodes,
    }),
    [
      workspacesPromise,
      channelsPromise,
      sidebarOpen,
      manualTab,
      lastTab,
      selectTab,
      editingWorkspaceId,
      toggleWorkspaceEdit,
      pendingNodeIds,
      addPendingNodes,
      removePendingNodes,
    ],
  );

  return <DashboardContext value={value}>{children}</DashboardContext>;
}

export function useDashboard() {
  const context = useContext(DashboardContext);
  if (!context) throw new Error("useDashboard must be used inside <DashboardProvider>");
  return context;
}

export function useActiveTab(): SidebarTab {
  const pathname = usePathname();
  const { manualTab, lastTab } = useDashboard();
  return resolveActiveTab(pathname, manualTab, lastTab);
}
