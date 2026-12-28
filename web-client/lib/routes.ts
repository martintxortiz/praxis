/** Page addresses, and which sidebar tab each of them belongs to. */

export const HOME = "/dashboard";
export const LOGIN = "/login";
/** The first page of the settings. */
export const SETTINGS = "/settings/users";
/** Only in development. */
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

/** The tab and item shown at an address, or null on pages that show no item. */
export function parseItemPath(path: string): { readonly tab: SidebarTab; readonly id: string } | null {
  for (const tab of Object.keys(TAB_PATHS) as SidebarTab[]) {
    const prefix = `${TAB_PATHS[tab]}/`;
    const segment = path.startsWith(prefix) ? path.slice(prefix.length).split("/")[0] : "";
    if (segment) return { tab, id: decodeSegment(segment) };
  }
  return null;
}

/** Addresses can be typed by hand, so the encoding is not always valid. */
export function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}
