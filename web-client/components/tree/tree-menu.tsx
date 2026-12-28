import { ContextMenu } from "@kobalte/core/context-menu";
import { Show, untrack } from "solid-js";
import { Icon } from "@/components/ui/icon";
import {
  AddAltIcon,
  BoxIcon,
  ChevronRightIcon,
  CopyIcon,
  EditIcon,
  FolderAddIcon,
  ResetIcon,
  SendIcon,
  ShareIcon,
  TrashCanIcon,
} from "@/components/ui/icons";
import { MENU, MenuItem, MenuPopup, MenuSeparator, isMac } from "@/components/ui/menu";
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
  /** For items that are archived. */
  readonly onRestore?: (nodes: readonly TreeNode[]) => void;
  readonly onDelete?: (nodes: readonly TreeNode[]) => void;
}

export type CopiedField = "name" | "path" | "id";

/** The context menu of a tree. */
export function TreeMenu(props: {
  /** The rows the menu is for. None when it was opened on the empty space below them. */
  nodes: readonly TreeNode[];
  actions: TreeActions;
  onCopy: (nodes: readonly TreeNode[], field: CopiedField) => void;
}) {
  const single = () => (props.nodes.length === 1 ? props.nodes[0] : undefined);
  const count = () => (single() ? "" : ` ${props.nodes.length} items`);
  const plural = () => (single() ? "" : "s");
  const { onCreate, onSend, onEdit, onGroup, onArchive, onRestore, onDelete } = untrack(() => props.actions);

  return (
    <MenuPopup class="min-w-50">
      <Show
        when={props.nodes.length > 0}
        fallback={<MenuItem icon={AddAltIcon} label="New item" disabled={!onCreate} onSelect={() => onCreate?.()} />}
      >
        <Show when={onCreate && single()}>
          {(node) => (
            <>
              <MenuItem icon={AddAltIcon} label="New item" onSelect={() => onCreate?.(node().isGroup ? node().id : node().parentId)} />
              <MenuSeparator />
            </>
          )}
        </Show>
        <Show when={onSend && single()?.canSend && single()}>
          {(node) => <MenuItem icon={SendIcon} label="Send command" onSelect={() => onSend?.(node())} />}
        </Show>
        <Show when={onEdit && single()}>{(node) => <MenuItem icon={EditIcon} label="Edit" shortcut="F2" onSelect={() => onEdit?.(node())} />}</Show>
        <Show when={onGroup}>
          <MenuItem icon={FolderAddIcon} label={`Group${count()}`} onSelect={() => onGroup?.(props.nodes)} />
        </Show>
        <Show when={onArchive}>
          <MenuItem icon={BoxIcon} label={`Archive${count()}`} onSelect={() => onArchive?.(props.nodes)} />
          <MenuSeparator />
        </Show>
        <Show when={onRestore}>
          <MenuItem icon={ResetIcon} label={`Restore${count()}`} onSelect={() => onRestore?.(props.nodes)} />
        </Show>
        <Show when={onDelete}>
          <MenuItem icon={TrashCanIcon} label={`Delete${count()}`} shortcut="Del" onSelect={() => onDelete?.(props.nodes)} />
          <MenuSeparator />
        </Show>
        <MenuItem icon={ShareIcon} label={`Share${count()}`} disabled />
        <ContextMenu.Sub gutter={8} shift={-4}>
          <ContextMenu.SubTrigger class={cn(POPUP_ITEM, "data-[expanded]:bg-surface-raised-hover")}>
            <Icon icon={CopyIcon} class={POPUP_ICON} />
            <span class="whitespace-nowrap">Copy</span>
            <Icon icon={ChevronRightIcon} class="ml-auto text-neutral-400 group-data-[highlighted]:text-neutral-300" />
          </ContextMenu.SubTrigger>
          <ContextMenu.Portal>
            <ContextMenu.SubContent class={cn(MENU, "min-w-36")}>
              <MenuItem
                icon={CopyIcon}
                label={`Name${plural()}`}
                shortcut={isMac() ? "⌘C" : "Ctrl+C"}
                onSelect={() => props.onCopy(props.nodes, "name")}
              />
              <MenuItem icon={CopyIcon} label={`Path${plural()}`} onSelect={() => props.onCopy(props.nodes, "path")} />
              <MenuItem icon={CopyIcon} label={`ID${plural()}`} onSelect={() => props.onCopy(props.nodes, "id")} />
            </ContextMenu.SubContent>
          </ContextMenu.Portal>
        </ContextMenu.Sub>
      </Show>
    </MenuPopup>
  );
}
