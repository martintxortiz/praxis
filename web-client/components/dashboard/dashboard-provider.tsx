"use client";

import { usePathname } from "next/navigation";
import {
  Suspense,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { parseDashboardRoute, type SidebarTab } from "@/lib/dashboard-routes";
import { useStorage } from "@/lib/storage";
import { SIDEBAR_OPEN_KEY } from "@/lib/storage-keys";

type DashboardContextValue = {
  activeTab: SidebarTab;
  sidebarOpen: boolean;
  selectTab: (tab: SidebarTab) => void;
};

const DashboardContext = createContext<DashboardContextValue | null>(null);

function syncSidebarClosedAttr(open: boolean) {
  if (open) {
    delete document.documentElement.dataset.sidebarClosed;
  } else {
    document.documentElement.dataset.sidebarClosed = "true";
  }
}

// Keep pathname reading inside Suspense so dynamic routes don't block the layout shell.
function RouteTabSync({ onRouteTab }: { onRouteTab: (tab: SidebarTab) => void }) {
  const pathname = usePathname();
  const routeTab = parseDashboardRoute(pathname)?.tab ?? null;
  const prevTabRef = useRef<SidebarTab | null>(null);

  useEffect(() => {
    if (routeTab && routeTab !== prevTabRef.current) {
      onRouteTab(routeTab);
    }
    prevTabRef.current = routeTab;
  }, [routeTab, onRouteTab]);

  return null;
}

export function DashboardProvider({ children }: { children: ReactNode }) {
  const [activeTab, setActiveTab] = useState<SidebarTab>("explorer");
  const [savedOpen, saveOpen] = useStorage(SIDEBAR_OPEN_KEY, true);
  const sidebarOpen = savedOpen !== false;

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
    (tab: SidebarTab) => {
      if (sidebarOpen && activeTab === tab) {
        setSidebarOpen(false);
        return;
      }
      setActiveTab(tab);
      setSidebarOpen(true);
    },
    [activeTab, setSidebarOpen, sidebarOpen],
  );

  const value = useMemo(
    () => ({
      activeTab,
      sidebarOpen,
      selectTab,
    }),
    [activeTab, sidebarOpen, selectTab],
  );

  return (
    <DashboardContext value={value}>
      <Suspense fallback={null}>
        <RouteTabSync onRouteTab={setActiveTab} />
      </Suspense>
      {children}
    </DashboardContext>
  );
}

export function useDashboard() {
  const context = useContext(DashboardContext);
  if (!context) {
    throw new Error("useDashboard must be used inside <DashboardProvider>");
  }
  return context;
}
