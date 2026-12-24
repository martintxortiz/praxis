export type SidebarTab = "explorer" | "channels" | "runs" | "devices";
export type TreeKind = "Workspaces" | "Channels";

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

export function decodeRouteParam(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function matchRouteId(pathname: string, basePath: string): string | null {
  const prefix = `${basePath}/`;
  if (!pathname.startsWith(prefix)) return null;
  const segment = pathname.slice(prefix.length).split("/")[0];
  return segment ? decodeRouteParam(segment) : null;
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

export const WORKSPACE_NODE_TYPES = [
  { value: "SCHEMATIC", label: "Schematic" },
  { value: "GRID", label: "Grid" },
  { value: "TABLE", label: "Table" },
  { value: "GROUP", label: "Group" },
] as const;

export const CHANNEL_NODE_TYPES = [
  { value: "DATA", label: "Data" },
  { value: "COMMAND", label: "Command" },
  { value: "VIRTUAL", label: "Virtual" },
  { value: "GROUP", label: "Group" },
] as const;

export type WorkspaceCreatableType = (typeof WORKSPACE_NODE_TYPES)[number]["value"];
export type WorkspaceLeafType = Exclude<WorkspaceCreatableType, "GROUP">;

export type ChannelCreatableType = (typeof CHANNEL_NODE_TYPES)[number]["value"];
export type ChannelLeafType = Exclude<ChannelCreatableType, "GROUP">;

export type AnyCreatableNodeType = WorkspaceCreatableType | ChannelCreatableType;
export type AnyLeafType = WorkspaceLeafType | ChannelLeafType;

export type FlatNodeRow<T extends string = AnyLeafType> = {
  id: string;
  parent_id: string | null;
  name: string;
  key?: string;
  description?: string;
  type: "ROOT" | "GROUP" | T;
};

export type WorkspaceNode = FlatNodeRow<WorkspaceLeafType>;
export type ChannelNode = FlatNodeRow<ChannelLeafType>;

export type EditableNode = {
  id: string;
  name: string;
  type: AnyCreatableNodeType;
  parent_id: string | null;
  key?: string;
  description?: string;
};

export const TREE_VALID_TYPES: Record<TreeKind, ReadonlySet<string>> = {
  Workspaces: new Set(["ROOT", ...WORKSPACE_NODE_TYPES.map((t) => t.value)]),
  Channels: new Set(["ROOT", ...CHANNEL_NODE_TYPES.map((t) => t.value)]),
};

export const CHANNEL_LEAF_TYPES = new Set<string>(
  CHANNEL_NODE_TYPES.filter((t) => t.value !== "GROUP").map((t) => t.value),
);

export const ALL_CREATABLE_TYPES = new Set<string>([
  ...WORKSPACE_NODE_TYPES.map((t) => t.value),
  ...CHANNEL_NODE_TYPES.map((t) => t.value),
]);

export const CHANNEL_KEY_PATTERN = /^[A-Za-z0-9_]+$/;

/**
 * Normalize user input into a URL-safe signal key (`[A-Za-z0-9_]`):
 * spaces become `_`, and `-`, `/`, and all other non-identifier characters are removed.
 */
export function sanitizeChannelKey(value: string): string {
  return value.replace(/\s+/g, "_").replace(/[^A-Za-z0-9_]/g, "");
}

export function isValidChannelKey(value: string): boolean {
  return CHANNEL_KEY_PATTERN.test(value);
}

export type DeviceKind =
  | "compute"
  | "daq"
  | "power"
  | "radio"
  | "server"
  | "antenna"
  | "controller";

export type DeviceGroupSpec = {
  readonly name: string;
  readonly items: readonly (readonly [name: string, kind: DeviceKind])[];
};

export const DEVICE_GROUPS: readonly DeviceGroupSpec[] = [
  {
    name: "Onboard",
    items: [
      ["Compute Node 1", "compute"],
      ["Compute Node 2", "compute"],
      ["Compute Node 3", "compute"],
      ["DAQ Unit 1", "daq"],
      ["DAQ Unit 2", "daq"],
      ["Power Controller", "power"],
      ["S-Band Transceiver", "radio"],
    ],
  },
  {
    name: "Ground",
    items: [
      ["Ground Station 1", "server"],
      ["Ground Station 2", "server"],
      ["Telemetry Dish 1", "antenna"],
      ["Telemetry Dish 2", "antenna"],
      ["Pad Controller", "controller"],
    ],
  },
];

export function deviceIdFromName(name: string) {
  return name.toLowerCase().replace(/\s+/g, "-");
}

export function findDeviceSpec(id: string): { id: string; name: string; kind: DeviceKind } | null {
  for (const group of DEVICE_GROUPS) {
    for (const [name, kind] of group.items) {
      const itemId = deviceIdFromName(name);
      if (itemId === id) return { id: itemId, name, kind };
    }
  }
  return null;
}

export function findLeafNode<T extends string>(
  nodes: readonly FlatNodeRow<T>[] | null | undefined,
  id: string,
): (FlatNodeRow<T> & { type: T }) | null {
  const node = nodes?.find((n) => n.id === id);
  if (!node || node.type === "ROOT" || node.type === "GROUP") return null;
  return node as FlatNodeRow<T> & { type: T };
}
