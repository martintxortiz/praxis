"use client";

import { ContextMenu } from "@base-ui/react/context-menu";
import { AddAlt, Box, ChevronRight, Copy, Edit, Share } from "@carbon/icons-react";
import {
  ContextMenuItem,
  ContextMenuSeparator,
  isMacPlatform,
} from "@/components/ui/context-menu-item";
import { cn } from "@/lib/cn";
import { isGroup, type CopyField, type TreeEntry, type TreeNode } from "@/lib/tree";
import { POPUP_CLASS, POPUP_ICON_CLASS, POPUP_ITEM_CLASS, POPUP_MOTION } from "@/lib/ui";

export type TreeMenuTarget =
  | { kind: "nodes"; rowId: string; entries: readonly TreeEntry[] }
  | { kind: "background" };

export type TreeMenuActions = {
  onCopy: (entries: readonly TreeEntry[], field: CopyField) => void;
  onCreate?: (parentId?: string) => void;
  onEdit?: (node: TreeNode) => void;
  onArchive?: (nodes: TreeNode[]) => void;
};

export function TreeContextMenuPopup({
  target,
  actions,
}: {
  target: TreeMenuTarget | null;
  actions: TreeMenuActions;
}) {
  if (!target) return null;
  const mod = isMacPlatform() ? "⌘" : "Ctrl+";

  const renderContent = () => {
    if (target.kind === "background") {
      return <ContextMenuItem icon={AddAlt} label="New item" onClick={() => actions.onCreate?.()} />;
    }

    const { entries } = target;
    const nodes = entries.map((e) => e.node);
    const single = entries.length === 1 ? entries[0] : null;
    const plural = entries.length > 1;
    const suffix = single ? "" : ` ${entries.length} items`;
    const hasCreate = Boolean(single && actions.onCreate);
    const hasEdit = Boolean(single && actions.onEdit);
    const hasArchive = Boolean(actions.onArchive);

    return (
      <>
        {hasCreate && single && (
          <>
            <ContextMenuItem
              icon={AddAlt}
              label="New item"
              onClick={() =>
                actions.onCreate?.(isGroup(single.node) ? single.node.id : single.ancestors.at(-1)?.id)
              }
            />
            {(hasEdit || hasArchive) && <ContextMenuSeparator />}
          </>
        )}
        {hasEdit && single && (
          <ContextMenuItem icon={Edit} label="Edit" onClick={() => actions.onEdit?.(single.node)} />
        )}
        {hasArchive && (
          <ContextMenuItem
            icon={Box}
            label={`Archive${suffix}`}
            onClick={() => actions.onArchive?.(nodes)}
          />
        )}
        {(hasCreate || hasEdit || hasArchive) && <ContextMenuSeparator />}
        {/* Placeholder Share action */}
        <ContextMenuItem icon={Share} label={`Share${suffix}`} />
        <ContextMenu.SubmenuRoot>
          <ContextMenu.SubmenuTrigger
            className={cn(POPUP_ITEM_CLASS, "data-[popup-open]:bg-surface-raised-hover")}
          >
            <Copy size={16} className={POPUP_ICON_CLASS} />
            <span className="whitespace-nowrap">Copy</span>
            <ChevronRight
              size={16}
              className="ml-auto shrink-0 text-neutral-500 group-data-[highlighted]:text-neutral-300"
            />
          </ContextMenu.SubmenuTrigger>
          <ContextMenu.Portal>
            <ContextMenu.Positioner className="z-50 outline-none" sideOffset={8} alignOffset={-4}>
              <ContextMenu.Popup className={cn(POPUP_CLASS, POPUP_MOTION, "min-w-36")}>
                <ContextMenuItem
                  icon={Copy}
                  label={plural ? "Names" : "Name"}
                  shortcut={`${mod}C`}
                  onClick={() => actions.onCopy(entries, "name")}
                />
                <ContextMenuItem
                  icon={Copy}
                  label={plural ? "Paths" : "Path"}
                  onClick={() => actions.onCopy(entries, "path")}
                />
                <ContextMenuItem
                  icon={Copy}
                  label={plural ? "IDs" : "ID"}
                  onClick={() => actions.onCopy(entries, "id")}
                />
              </ContextMenu.Popup>
            </ContextMenu.Positioner>
          </ContextMenu.Portal>
        </ContextMenu.SubmenuRoot>
      </>
    );
  };

  return (
    <ContextMenu.Portal>
      <ContextMenu.Positioner className="z-50 outline-none">
        <ContextMenu.Popup className={cn(POPUP_CLASS, POPUP_MOTION, "w-max min-w-50")}>
          {renderContent()}
        </ContextMenu.Popup>
      </ContextMenu.Positioner>
    </ContextMenu.Portal>
  );
}
