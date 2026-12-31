export const HOME = "/dashboard";
export const LOGIN = "/login";
export const SETTINGS = "/settings/users";
export const TOAST_TEST = "/dashboard/toasts";

const TAB_PATHS = {
  explorer: "/dashboard/workspace",
  channels: "/dashboard/channel",
  runs: "/dashboard/run",
  devices: "/dashboard/device",
  settings: "/settings",
} as const;

export type SidebarTab = keyof typeof TAB_PATHS;

export const itemPath = (tab: SidebarTab, id: string) => `${TAB_PATHS[tab]}/${encodeURIComponent(id)}`;

export function parseItemPath(path: string): { readonly tab: SidebarTab; readonly id: string } | null {
  for (const tab of Object.keys(TAB_PATHS) as SidebarTab[]) {
    const prefix = `${TAB_PATHS[tab]}/`;
    if (!path.startsWith(prefix)) continue;
    const rest = path.slice(prefix.length);
    if (rest && !rest.includes("/")) return { tab, id: decodeSegment(rest) };
  }
  return null;
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}
