"use client";

import { ContextMenu } from "@base-ui/react/context-menu";
import {
  AddAlt,
  Box,
  ChevronRight,
  Copy,
  Edit,
  SettingsAdjust,
  Share,
  type CarbonIconType,
} from "@carbon/icons-react";
import { cn } from "@/lib/cn";
import { isGroup, type TreeGroup, type TreeNode } from "@/lib/tree";
import {
  POPUP_CLASS,
  POPUP_ICON_CLASS,
  POPUP_ITEM_CLASS,
  POPUP_MOTION,
} from "@/lib/ui";

/** A tree node plus the groups above it (root first), used for paths. */
export type TreeMenuEntry = {
  node: TreeNode;
  ancestors: readonly TreeGroup[];
};

/** What the menu was opened on: one or more rows, or the empty tree area. */
export type TreeMenuTarget =
  | { kind: "nodes"; rowId: string; entries: readonly TreeMenuEntry[] }
  | { kind: "background" };

export type CopyField = "name" | "path" | "id";

export type TreeMenuActions = {
  onCopy: (entries: readonly TreeMenuEntry[], field: CopyField) => void;
  onCreate?: (parentId?: string) => void;
  onRename?: (node: TreeNode) => void;
  /** Edit the node's properties (name, description, …). */
  onOpenProperties?: (node: TreeNode) => void;
  onArchive?: (nodes: TreeNode[]) => void;
  onShare?: (nodes: TreeNode[]) => void;
};

export function formatEntries(
  entries: readonly TreeMenuEntry[],
  field: CopyField,
  rootLabel: string,
) {
  return entries
    .map(({ node, ancestors }) =>
      field === "id"
        ? node.id
        : field === "path"
          ? [rootLabel, ...ancestors.map((a) => a.name), node.name].join(" / ")
          : node.name,
    )
    .join("\n");
}

/** Group a new item should be created in: the group itself, or a leaf's parent. */
function createParentId({ node, ancestors }: TreeMenuEntry) {
  return isGroup(node) ? node.id : ancestors.at(-1)?.id;
}

function isMacPlatform() {
  return (
    typeof navigator !== "undefined" &&
    /Mac|iPhone|iPad|iPod/.test(navigator.userAgent)
  );
}

function Separator() {
  return <ContextMenu.Separator className="mx-1 my-1 h-px bg-white/10" />;
}

function Item({
  icon: Icon,
  label,
  shortcut,
  onClick,
}: {
  icon: CarbonIconType;
  label: string;
  shortcut?: string;
  onClick?: () => void;
}) {
  return (
    <ContextMenu.Item onClick={onClick} className={POPUP_ITEM_CLASS}>
      <Icon size={16} className={POPUP_ICON_CLASS} />
      <span className="whitespace-nowrap">{label}</span>
      {shortcut && (
        <kbd className="ml-auto shrink-0 pl-6 font-sans text-xs text-neutral-500 group-data-[highlighted]:text-neutral-300">
          {shortcut}
        </kbd>
      )}
    </ContextMenu.Item>
  );
}

function CopySubmenu({
  entries,
  onCopy,
  mod,
}: {
  entries: readonly TreeMenuEntry[];
  onCopy: TreeMenuActions["onCopy"];
  mod: string;
}) {
  const plural = entries.length > 1;

  return (
    <ContextMenu.SubmenuRoot>
      <ContextMenu.SubmenuTrigger
        className={cn(
          POPUP_ITEM_CLASS,
          "data-[popup-open]:bg-surface-raised-hover",
        )}
      >
        <Copy size={16} className={POPUP_ICON_CLASS} />
        <span className="whitespace-nowrap">Copy</span>
        <ChevronRight
          size={16}
          className="ml-auto shrink-0 text-neutral-500 group-data-[highlighted]:text-neutral-300"
        />
      </ContextMenu.SubmenuTrigger>
      <ContextMenu.Portal>
        <ContextMenu.Positioner
          className="z-50 outline-none"
          sideOffset={8}
          alignOffset={-4}
        >
          <ContextMenu.Popup
            className={cn(POPUP_CLASS, POPUP_MOTION, "min-w-36")}
          >
            <Item
              icon={Copy}
              label={plural ? "Names" : "Name"}
              shortcut={`${mod}C`}
              onClick={() => onCopy(entries, "name")}
            />
            <Item
              icon={Copy}
              label={plural ? "Paths" : "Path"}
              onClick={() => onCopy(entries, "path")}
            />
            <Item
              icon={Copy}
              label={plural ? "IDs" : "ID"}
              onClick={() => onCopy(entries, "id")}
            />
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Portal>
    </ContextMenu.SubmenuRoot>
  );
}

function NodesMenu({
  entries,
  actions,
  mod,
}: {
  entries: readonly TreeMenuEntry[];
  actions: TreeMenuActions;
  mod: string;
}) {
  const nodes = entries.map((entry) => entry.node);
  const single = entries.length === 1 ? entries[0] : null;
  const suffix = single ? "" : ` ${entries.length} items`;

  return (
    <>
      {single && actions.onCreate && (
        <>
          <Item
            icon={AddAlt}
            label="New item"
            onClick={() => actions.onCreate?.(createParentId(single))}
          />
          <Separator />
        </>
      )}
      {single && (
        <Item
          icon={Edit}
          label="Rename"
          onClick={() => actions.onRename?.(single.node)}
        />
      )}
      {single && (
        <Item
          icon={SettingsAdjust}
          label="Properties"
          onClick={() => actions.onOpenProperties?.(single.node)}
        />
      )}
      <Item
        icon={Box}
        label={`Archive${suffix}`}
        onClick={() => actions.onArchive?.(nodes)}
      />
      <Separator />
      <Item
        icon={Share}
        label={`Share${suffix}`}
        onClick={() => actions.onShare?.(nodes)}
      />
      <CopySubmenu entries={entries} onCopy={actions.onCopy} mod={mod} />
    </>
  );
}

/** Popup for the tree's context menu. Render inside a `ContextMenu.Root`. */
export function TreeContextMenuPopup({
  target,
  actions,
}: {
  target: TreeMenuTarget | null;
  actions: TreeMenuActions;
}) {
  if (!target) return null;
  const mod = isMacPlatform() ? "⌘" : "Ctrl+";

  return (
    <ContextMenu.Portal>
      <ContextMenu.Positioner className="z-50 outline-none">
        <ContextMenu.Popup
          className={cn(POPUP_CLASS, POPUP_MOTION, "w-max min-w-50")}
        >
          {target.kind === "background" ? (
            <Item
              icon={AddAlt}
              label="New item"
              onClick={() => actions.onCreate?.()}
            />
          ) : (
            <NodesMenu entries={target.entries} actions={actions} mod={mod} />
          )}
        </ContextMenu.Popup>
      </ContextMenu.Positioner>
    </ContextMenu.Portal>
  );
}
