import {
  Activity,
  BareMetalServer,
  Channels,
  ChartVennDiagram,
  Chip,
  ConnectionSignal,
  EdgeNode,
  ExpandAll,
  Flash,
  Folder,
  FunctionMath,
  Grid,
  IotConnect,
  Router,
  SatelliteRadar,
  TableSplit,
  Terminal,
  ViewNext,
  type CarbonIconType,
} from "@carbon/icons-react";
import {
  TAB_ROUTES,
  parseDashboardRoute,
  type SidebarTab,
} from "./dashboard-routes";
import {
  buildTreeFromFlat,
  findTreeItem,
  type FlatNodeRow,
  type TreeGroup,
  type TreeItem,
  type TreeNode,
} from "./tree";

export type { SidebarTab } from "./dashboard-routes";
export type { FolderNode, TreeGroup, TreeItem, TreeNode } from "./tree";

export const NODE_TYPES = [
  { value: "SCHEMATIC", label: "Schematic", icon: ChartVennDiagram },
  { value: "GRID", label: "Grid", icon: Grid },
  { value: "TABLE", label: "Table", icon: TableSplit },
  { value: "GROUP", label: "Group", icon: Folder },
] as const;

export type CreatableNodeType = (typeof NODE_TYPES)[number]["value"];
export type WorkspaceLeafType = Exclude<CreatableNodeType, "GROUP">;
export type WorkspaceNodeType = "ROOT" | CreatableNodeType;
export type WorkspaceNode = FlatNodeRow<WorkspaceLeafType>;

function makeGroup<K extends string>(
  prefix: string,
  icons: Record<K, CarbonIconType>,
  name: string,
  items: readonly (readonly [string, K])[],
  mono = false,
): TreeGroup {
  return {
    id: `${prefix}:${name}`,
    name,
    children: items.map(([item, kind]) => ({
      id: item.toLowerCase().replace(/\s+/g, "-"),
      name: item,
      icon: icons[kind],
      ...(mono && { mono: true }),
    })),
  };
}

const CHANNEL_ICONS = {
  data: Activity,
  command: Terminal,
  calculated: FunctionMath,
} as const;

export const CHANNELS_TREE: readonly TreeNode[] = [
  makeGroup(
    "channels",
    CHANNEL_ICONS,
    "Propulsion",
    [
      ["lox_tank_pressure", "data"],
      ["ch4_tank_pressure", "data"],
      ["raptor_01_chamber_p", "data"],
      ["lox_main_valve_cmd", "command"],
      ["igniter_arm_cmd", "command"],
      ["mixture_ratio", "calculated"],
    ],
    true,
  ),
  makeGroup(
    "channels",
    CHANNEL_ICONS,
    "Power",
    [
      ["bus_a_voltage", "data"],
      ["battery_01_soc", "data"],
      ["bus_a_enable_cmd", "command"],
      ["total_power_draw", "calculated"],
    ],
    true,
  ),
  makeGroup(
    "channels",
    CHANNEL_ICONS,
    "GNC",
    [
      ["imu_01_gyro_xyz", "data"],
      ["altitude_agl", "data"],
      ["guidance_mode_cmd", "command"],
      ["apogee_estimate", "calculated"],
    ],
    true,
  ),
];

const DEVICE_ICONS = {
  compute: Chip,
  daq: EdgeNode,
  power: Flash,
  radio: ConnectionSignal,
  server: BareMetalServer,
  antenna: SatelliteRadar,
  controller: Router,
} as const;

export const DEVICES_TREE: readonly TreeNode[] = [
  makeGroup("devices", DEVICE_ICONS, "Onboard", [
    ["Compute Node 1", "compute"],
    ["Compute Node 2", "compute"],
    ["Compute Node 3", "compute"],
    ["DAQ Unit 1", "daq"],
    ["DAQ Unit 2", "daq"],
    ["Power Controller", "power"],
    ["S-Band Transceiver", "radio"],
  ]),
  makeGroup("devices", DEVICE_ICONS, "Ground", [
    ["Ground Station 1", "server"],
    ["Ground Station 2", "server"],
    ["Telemetry Dish 1", "antenna"],
    ["Telemetry Dish 2", "antenna"],
    ["Pad Controller", "controller"],
  ]),
];

export const SIDEBAR_TABS: readonly {
  id: SidebarTab;
  label: string;
  route: string;
  icon: CarbonIconType;
  tree?: readonly TreeNode[];
}[] = [
  { id: "explorer", label: "Explorer", route: TAB_ROUTES.explorer, icon: ExpandAll },
  { id: "channels", label: "Channels", route: TAB_ROUTES.channels, icon: Channels, tree: CHANNELS_TREE },
  { id: "runs", label: "Runs", route: TAB_ROUTES.runs, icon: ViewNext, tree: [] },
  { id: "devices", label: "Devices", route: TAB_ROUTES.devices, icon: IotConnect, tree: DEVICES_TREE },
];

const WORKSPACE_ICONS: Record<WorkspaceLeafType, CarbonIconType> = {
  SCHEMATIC: ChartVennDiagram,
  GRID: Grid,
  TABLE: TableSplit,
};

export function buildWorkspaceTree(nodes: readonly WorkspaceNode[]) {
  return buildTreeFromFlat(nodes, (type) => WORKSPACE_ICONS[type]);
}

export function resolveRouteItem(
  pathname: string,
  workspaces: readonly WorkspaceNode[] | null,
): TreeItem | null {
  const route = parseDashboardRoute(pathname);
  if (!route) return null;

  if (route.tab === "explorer") {
    const node = workspaces?.find((n) => n.id === route.id);
    if (!node || node.type === "ROOT" || node.type === "GROUP") return null;
    return { id: node.id, name: node.name, icon: WORKSPACE_ICONS[node.type] };
  }

  const tree = SIDEBAR_TABS.find((t) => t.id === route.tab)?.tree;
  return tree ? findTreeItem(tree, route.id) : null;
}
