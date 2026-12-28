import type { Option } from "@/components/ui/form-controls";
import type { IconShape } from "@/components/ui/icon";
import {
  BooleanIcon,
  CharacterDecimalIcon,
  CharacterWholeNumberIcon,
  ChartVennDiagramIcon,
  DataSetIcon,
  FolderIcon,
  FunctionIcon,
  GridIcon,
  IotConnectIcon,
  StringTextIcon,
  TableSplitIcon,
  WaveformIcon,
} from "@/components/ui/icons";
import type { SidebarTab } from "@/lib/routes";
import { DATA_TYPES, LEAF_TYPES } from "@/lib/rules";
import type { DataType, NodeType, Priority, TreeName } from "./node";

/** How each type of node and each tree is shown. A new type has to be added to the API first, see `lib/rules.ts`. */

export const NODE_TYPES: Record<NodeType, { readonly label: string; readonly icon: IconShape }> = {
  SCHEMATIC: { label: "Schematic", icon: ChartVennDiagramIcon },
  GRID: { label: "Grid", icon: GridIcon },
  TABLE: { label: "Table", icon: TableSplitIcon },
  DATA: { label: "Data", icon: WaveformIcon },
  COMMAND: { label: "Command", icon: DataSetIcon },
  VIRTUAL: { label: "Virtual", icon: FunctionIcon },
  DEVICE: { label: "Device", icon: IotConnectIcon },
  GROUP: { label: "Group", icon: FolderIcon },
};

export const DATA_TYPE_LOOKS: Record<DataType, { readonly label: string; readonly icon: IconShape }> = {
  float: { label: "Float", icon: CharacterDecimalIcon },
  int: { label: "Integer", icon: CharacterWholeNumberIcon },
  bool: { label: "Boolean", icon: BooleanIcon },
  str: { label: "String", icon: StringTextIcon },
};

export const DATA_TYPE_OPTIONS = DATA_TYPES.map((type) => ({ value: type, ...DATA_TYPE_LOOKS[type] }));

const PRIORITY_BARS = ["M1 8h4v4H1Z", ["M6 5h4v7H6ZM7 6v5h2V6Z", "M6 5h4v7H6Z"], ["M11 2h4v10h-4ZM12 3v8h2V3Z", "M11 2h4v10h-4Z"]] as const;

/** Stepped priority bars on a 16×16 grid, aligned to the text baseline so they sit level with the label. */
function priorityIcon(filled: 1 | 2 | 3): IconShape {
  const d = `${PRIORITY_BARS[0]}${PRIORITY_BARS[1][filled >= 2 ? 1 : 0]}${PRIORITY_BARS[2][filled >= 3 ? 1 : 0]}`;
  return { attrs: { viewBox: "0 0 16 16" }, content: [{ elem: "path", attrs: { d } }] };
}

export const PRIORITY_OPTIONS: readonly Option<Priority>[] = [
  { value: "normal", label: "Normal", icon: priorityIcon(1) },
  {
    value: "high",
    label: "High",
    icon: priorityIcon(2),
    iconClass: "text-connecting",
    labelClass: "font-bold",
  },
  {
    value: "critical",
    label: "Critical",
    icon: priorityIcon(3),
    iconClass: "text-danger",
    labelClass: "font-bold text-danger",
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
