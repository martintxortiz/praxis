import { ChartVennDiagram, DataSet, Folder, Function_2, Grid, TableSplit, Waveform, type CarbonIconType } from "@carbon/icons-react";
import type { SidebarTab } from "@/lib/routes";
import { LEAF_TYPES, type NodeType, type TreeName } from "./node";

/** How each type of node and each tree is shown. A new type also has to be added to `LEAF_TYPES` in `node.ts`. */

export const NODE_TYPES: Record<NodeType, { readonly label: string; readonly icon: CarbonIconType }> = {
  SCHEMATIC: { label: "Schematic", icon: ChartVennDiagram },
  GRID: { label: "Grid", icon: Grid },
  TABLE: { label: "Table", icon: TableSplit },
  DATA: { label: "Data", icon: Waveform },
  COMMAND: { label: "Command", icon: DataSet },
  VIRTUAL: { label: "Virtual", icon: Function_2 },
  GROUP: { label: "Group", icon: Folder },
};

interface NodeTreeDefinition {
  readonly tab: SidebarTab;
  readonly itemName: string;
  /** Items open a page when clicked. Otherwise a click selects them. */
  readonly hasPages: boolean;
  /** Shows names in the monospaced font. */
  readonly isMono: boolean;
}

export const NODE_TREES: Record<TreeName, NodeTreeDefinition> = {
  Workspaces: { tab: "explorer", itemName: "workspace", hasPages: true, isMono: false },
  Channels: { tab: "channels", itemName: "channel", hasPages: false, isMono: true },
};

export const typeOptions = (tree: TreeName) =>
  [...LEAF_TYPES[tree], "GROUP" as const].map((type) => ({ value: type as NodeType, ...NODE_TYPES[type] }));
