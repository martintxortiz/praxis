"use client";

import { ContextMenu } from "@base-ui/react/context-menu";
import { AddAlt, Box, ChevronRight, Copy, Edit, FolderAdd, Send, Share } from "@carbon/icons-react";
import { MenuItem, MenuPopup, MenuSeparator, isMac } from "@/components/ui/menu";
import { POPUP_ICON, POPUP_ITEM } from "@/components/ui/styles";
import { cn } from "@/lib/cn";
import type { TreeNode } from "./tree";

/** What can be done with the items of a tree. Actions that are left out are not shown. */
export interface TreeActions {
  readonly onCreate?: (parentId?: string) => void;
  readonly onSend?: (node: TreeNode) => void;
  readonly onEdit?: (node: TreeNode) => void;
  /** Puts the items in a new folder. */
  readonly onGroup?: (nodes: readonly TreeNode[]) => void;
  readonly onArchive?: (nodes: readonly TreeNode[]) => void;
}

export type CopiedField = "name" | "path" | "id";

export function TreeMenu({
  nodes,
  onCopy,
  onCreate,
  onSend,
  onEdit,
  onGroup,
  onArchive,
}: TreeActions & {
  /** The rows the menu is for. None when it was opened on the empty space below them. */
  nodes: readonly TreeNode[];
  onCopy: (nodes: readonly TreeNode[], field: CopiedField) => void;
}) {
  const single = nodes.length === 1 ? nodes[0] : null;
  const count = single ? "" : ` ${nodes.length} items`;
  const plural = single ? "" : "s";

  if (nodes.length === 0) {
    return (
      <MenuPopup className="min-w-50">
        <MenuItem icon={AddAlt} label="New item" onClick={() => onCreate?.()} />
      </MenuPopup>
    );
  }
  return (
    <MenuPopup className="min-w-50">
      {single && onCreate && (
        <>
          <MenuItem icon={AddAlt} label="New item" onClick={() => onCreate(single.isGroup ? single.id : single.parentId)} />
          <MenuSeparator />
        </>
      )}
      {single?.canSend && onSend && <MenuItem icon={Send} label="Send command" onClick={() => onSend(single)} />}
      {single && onEdit && <MenuItem icon={Edit} label="Edit" shortcut="F2" onClick={() => onEdit(single)} />}
      {onGroup && <MenuItem icon={FolderAdd} label={`Group${count}`} onClick={() => onGroup(nodes)} />}
      {onArchive && (
        <>
          <MenuItem icon={Box} label={`Archive${count}`} onClick={() => onArchive(nodes)} />
          <MenuSeparator />
        </>
      )}
      {/* TODO: sharing does nothing yet. */}
      <MenuItem icon={Share} label={`Share${count}`} disabled />
      <ContextMenu.SubmenuRoot>
        <ContextMenu.SubmenuTrigger className={cn(POPUP_ITEM, "data-[popup-open]:bg-surface-raised-hover")}>
          <Copy size={16} className={POPUP_ICON} />
          <span className="whitespace-nowrap">Copy</span>
          <ChevronRight size={16} className="ml-auto shrink-0 text-neutral-400 group-data-[highlighted]:text-neutral-300" />
        </ContextMenu.SubmenuTrigger>
        <MenuPopup className="min-w-36" sideOffset={8} alignOffset={-4}>
          <MenuItem icon={Copy} label={`Name${plural}`} shortcut={isMac() ? "⌘C" : "Ctrl+C"} onClick={() => onCopy(nodes, "name")} />
          <MenuItem icon={Copy} label={`Path${plural}`} onClick={() => onCopy(nodes, "path")} />
          <MenuItem icon={Copy} label={`ID${plural}`} onClick={() => onCopy(nodes, "id")} />
        </MenuPopup>
      </ContextMenu.SubmenuRoot>
    </MenuPopup>
  );
}
