import {
  Boolean as BooleanIcon,
  CharacterDecimal,
  CharacterWholeNumber,
  ChartVennDiagram,
  DataSet,
  Folder,
  Function_2,
  Grid,
  IotConnect,
  StringText,
  TableSplit,
  Waveform,
  type CarbonIconType,
} from "@carbon/icons-react";
import { createElement } from "react";
import type { Icon, Option } from "@/components/ui/form-controls";
import type { SidebarTab } from "@/lib/routes";
import { DATA_TYPES, LEAF_TYPES } from "@/lib/rules";
import type { DataType, NodeType, Priority, TreeName } from "./node";

/** How each type of node and each tree is shown. A new type has to be added to the API first, see `lib/rules.ts`. */

export const NODE_TYPES: Record<NodeType, { readonly label: string; readonly icon: CarbonIconType }> = {
  SCHEMATIC: { label: "Schematic", icon: ChartVennDiagram },
  GRID: { label: "Grid", icon: Grid },
  TABLE: { label: "Table", icon: TableSplit },
  DATA: { label: "Data", icon: Waveform },
  COMMAND: { label: "Command", icon: DataSet },
  VIRTUAL: { label: "Virtual", icon: Function_2 },
  DEVICE: { label: "Device", icon: IotConnect },
  GROUP: { label: "Group", icon: Folder },
};

export const DATA_TYPE_LOOKS: Record<DataType, { readonly label: string; readonly icon: CarbonIconType }> = {
  float: { label: "Float", icon: CharacterDecimal },
  int: { label: "Integer", icon: CharacterWholeNumber },
  bool: { label: "Boolean", icon: BooleanIcon },
  str: { label: "String", icon: StringText },
};

export const DATA_TYPE_OPTIONS = DATA_TYPES.map((type) => ({ value: type, ...DATA_TYPE_LOOKS[type] }));

const PRIORITY_BARS = ["M1 8h4v4H1Z", ["M6 5h4v7H6ZM7 6v5h2V6Z", "M6 5h4v7H6Z"], ["M11 2h4v10h-4ZM12 3v8h2V3Z", "M11 2h4v10h-4Z"]] as const;

/** Stepped priority bars on a 16×16 grid, aligned to the text baseline so they sit level with the label. */
function priorityIcon(filled: 1 | 2 | 3): Icon {
  const d = `${PRIORITY_BARS[0]}${PRIORITY_BARS[1][filled >= 2 ? 1 : 0]}${PRIORITY_BARS[2][filled >= 3 ? 1 : 0]}`;
  return function PriorityIcon({ size = 16, className }) {
    return createElement(
      "svg",
      { width: size, height: size, viewBox: "0 0 16 16", fill: "currentColor", "aria-hidden": true, className },
      createElement("path", { d }),
    );
  };
}

export const PRIORITY_OPTIONS: readonly Option<Priority>[] = [
  { value: "normal", label: "Normal", icon: priorityIcon(1) },
  {
    value: "high",
    label: "High",
    icon: priorityIcon(2),
    iconClassName: "text-connecting",
    labelClassName: "font-bold",
  },
  {
    value: "critical",
    label: "Critical",
    icon: priorityIcon(3),
    iconClassName: "text-danger",
    labelClassName: "font-bold text-danger",
  },
];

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
  Devices: { tab: "devices", itemName: "device", hasPages: false, isMono: false },
};

export const typeOptions = (tree: TreeName) =>
  [...LEAF_TYPES[tree], "GROUP" as const].map((type) => ({ value: type as NodeType, ...NODE_TYPES[type] }));
