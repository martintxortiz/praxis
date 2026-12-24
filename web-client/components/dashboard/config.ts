import {
  BareMetalServer,
  Channels,
  ChartVennDiagram,
  Chip,
  ConnectionSignal,
  DataSet,
  EdgeNode,
  ExpandAll,
  Flash,
  Folder,
  Function_2,
  Grid,
  IotConnect,
  Router,
  SatelliteRadar,
  TableSplit,
  ViewNext,
  Waveform,
  type CarbonIconType,
} from "@carbon/icons-react";
import {
  CHANNEL_NODE_TYPES,
  DEVICE_GROUPS,
  TAB_ROUTES,
  WORKSPACE_NODE_TYPES,
  deviceIdFromName,
  type AnyCreatableNodeType,
  type ChannelLeafType,
  type ChannelNode,
  type DeviceKind,
  type SidebarTab,
  type WorkspaceLeafType,
  type WorkspaceNode,
} from "@/lib/nodes";
import { buildTreeFromFlat, type TreeNode } from "@/lib/tree";

export type NodeTypeOption<T extends AnyCreatableNodeType = AnyCreatableNodeType> = {
  readonly value: T;
  readonly label: string;
  readonly icon: CarbonIconType;
};

export const WORKSPACE_ICONS: Record<WorkspaceLeafType, CarbonIconType> = {
  SCHEMATIC: ChartVennDiagram,
  GRID: Grid,
  TABLE: TableSplit,
};

export const CHANNEL_ICONS: Record<ChannelLeafType, CarbonIconType> = {
  DATA: Waveform,
  COMMAND: DataSet,
  VIRTUAL: Function_2,
};

export const DEVICE_ICONS: Record<DeviceKind, CarbonIconType> = {
  compute: Chip,
  daq: EdgeNode,
  power: Flash,
  radio: ConnectionSignal,
  server: BareMetalServer,
  antenna: SatelliteRadar,
  controller: Router,
};

export const WORKSPACE_TYPE_OPTIONS: readonly NodeTypeOption[] =
  WORKSPACE_NODE_TYPES.map((t) => ({
    ...t,
    icon: t.value === "GROUP" ? Folder : WORKSPACE_ICONS[t.value],
  }));

export const CHANNEL_TYPE_OPTIONS: readonly NodeTypeOption[] =
  CHANNEL_NODE_TYPES.map((t) => ({
    ...t,
    icon: t.value === "GROUP" ? Folder : CHANNEL_ICONS[t.value],
  }));

export const DEVICES_TREE: readonly TreeNode[] = DEVICE_GROUPS.map((group) => ({
  id: `devices:${group.name}`,
  name: group.name,
  children: group.items.map(([name, kind]) => ({
    id: deviceIdFromName(name),
    name,
    icon: DEVICE_ICONS[kind],
  })),
}));

export const SIDEBAR_TABS: readonly {
  id: SidebarTab;
  label: string;
  route: string;
  icon: CarbonIconType;
}[] = [
  { id: "explorer", label: "Explorer", route: TAB_ROUTES.explorer, icon: ExpandAll },
  { id: "channels", label: "Channels", route: TAB_ROUTES.channels, icon: Channels },
  { id: "runs", label: "Runs", route: TAB_ROUTES.runs, icon: ViewNext },
  { id: "devices", label: "Devices", route: TAB_ROUTES.devices, icon: IotConnect },
];

export function buildWorkspaceTree(nodes: readonly WorkspaceNode[]) {
  return buildTreeFromFlat(nodes, (type) => WORKSPACE_ICONS[type], {
    defaultRootLabel: "Workspaces",
  });
}

export function buildChannelTree(nodes: readonly ChannelNode[]) {
  return buildTreeFromFlat(nodes, (type) => CHANNEL_ICONS[type], {
    mono: true,
    defaultRootLabel: "Channels",
  });
}
