export type SidebarTab = "explorer" | "channels" | "runs" | "devices";

export const DASHBOARD_HOME = "/dashboard";

export const TAB_ROUTES: Record<SidebarTab, string> = {
  explorer: "/dashboard/workspace",
  channels: "/dashboard/channel",
  runs: "/dashboard/run",
  devices: "/dashboard/device",
};

const ROUTE_ENTRIES = Object.entries(TAB_ROUTES) as [SidebarTab, string][];

export function itemHref(basePath: string, id: string) {
  return `${basePath}/${encodeURIComponent(id)}`;
}

export function matchRouteId(pathname: string, basePath: string): string | null {
  const prefix = `${basePath}/`;
  if (!pathname.startsWith(prefix)) return null;
  const segment = pathname.slice(prefix.length).split("/")[0];
  if (!segment) return null;
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function parseDashboardRoute(
  pathname: string,
): { tab: SidebarTab; id: string } | null {
  for (const [tab, route] of ROUTE_ENTRIES) {
    const id = matchRouteId(pathname, route);
    if (id !== null) return { tab, id };
  }
  return null;
}
