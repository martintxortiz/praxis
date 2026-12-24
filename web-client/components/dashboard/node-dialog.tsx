"use client";

import { Select } from "@base-ui/react/select";
import { Checkmark, ChevronDown, Search } from "@carbon/icons-react";
import {
  useMemo,
  useState,
  useTransition,
  type FormEvent,
  type ReactNode,
} from "react";
import { DialogError, DialogFooter, ModalDialog } from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/cn";
import { createNode, updateNode } from "@/lib/node-actions";
import {
  isValidChannelKey,
  sanitizeChannelKey,
  type AnyCreatableNodeType,
  type EditableNode,
} from "@/lib/nodes";
import { filterTree, hasFolder, indexTree, type FolderNode } from "@/lib/tree";
import {
  FOCUS_RING,
  POPUP_CLASS,
  POPUP_ICON_CLASS,
  POPUP_ITEM_CLASS,
} from "@/lib/ui";
import type { NodeTypeOption } from "./config";
import { FolderPicker } from "./folder-picker";

const SECTION_CLASS =
  "flex h-7 shrink-0 items-center bg-surface-section px-2 text-xs leading-none text-neutral-400 uppercase";
const FIELD_SURFACE = "rounded-[2px] bg-field";
const FIELD_CLASS = cn(
  FIELD_SURFACE,
  FOCUS_RING,
  "min-w-0 w-full px-2 text-neutral-100 hover:bg-field-hover",
);

function FieldRow({
  as: Tag = "div",
  label,
  required,
  className,
  children,
}: {
  as?: "div" | "label";
  label: string;
  required?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Tag
      className={cn(
        "grid grid-cols-[max(6rem,26%)_minmax(0,1fr)] items-start gap-2 pl-2",
        className,
      )}
    >
      <span className="flex h-7 items-center justify-between text-neutral-300">
        {label}
        {required && (
          <span aria-hidden="true" className="text-accent">
            *
          </span>
        )}
      </span>
      {children}
    </Tag>
  );
}

function NodeForm({
  nodeTypes,
  supportsKey,
  parentTree,
  initialParentId,
  initialNode,
  onSaved,
  onClose,
}: {
  nodeTypes: readonly NodeTypeOption[];
  supportsKey?: boolean;
  parentTree: FolderNode | null;
  initialParentId?: string;
  initialNode?: EditableNode;
  onSaved?: (parentId: string) => void;
  onClose: () => void;
}) {
  const isEdit = Boolean(initialNode);
  const rootId = parentTree?.id ?? "";
  const [type, setType] = useState<AnyCreatableNodeType>(
    initialNode?.type ?? nodeTypes[0].value,
  );
  const [parentId, setParentId] = useState(
    initialNode?.parent_id ?? initialParentId ?? rootId,
  );
  const [parentQuery, setParentQuery] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [keyValue, setKeyValue] = useState(initialNode?.key ?? "");
  const [customName, setCustomName] = useState<string | null>(
    initialNode ? initialNode.name : null,
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const resolvedParentId = hasFolder(parentTree, parentId) ? parentId : rootId;
  const activeType =
    nodeTypes.find((item) => item.value === type) ?? nodeTypes[0];
  const ActiveIcon = activeType.icon;
  const showKey = Boolean(supportsKey && type !== "GROUP");
  const name = showKey
    ? (customName ?? keyValue)
    : (customName ?? `Untitled ${activeType.label}`);
  const trimmedName = name.trim();
  const canSubmit =
    Boolean(trimmedName) &&
    Boolean(resolvedParentId) &&
    (isEdit || !showKey || isValidChannelKey(keyValue)) &&
    !pending;

  const isSearching = parentQuery.trim().length > 0;
  const visibleParent = useMemo(() => {
    if (!parentTree) return null;
    if (!isSearching) return parentTree;
    const children = filterTree(parentTree.children, parentQuery);
    if (children.length > 0) return { ...parentTree, children };
    return parentTree.name
      .toLowerCase()
      .includes(parentQuery.trim().toLowerCase())
      ? { ...parentTree, children: [] }
      : null;
  }, [parentTree, isSearching, parentQuery]);

  const openIds = useMemo(() => {
    if (!visibleParent) return new Set<string>();
    const allGroups = indexTree([visibleParent]).groupIds;
    return new Set(
      isSearching ? allGroups : allGroups.filter((id) => !collapsed.has(id)),
    );
  }, [visibleParent, isSearching, collapsed]);

  const toggleGroup = (id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!canSubmit) return;
    const description = String(
      new FormData(e.currentTarget).get("description") ?? "",
    );
    setError(null);

    startTransition(async () => {
      const result = initialNode
        ? await updateNode({
            id: initialNode.id,
            name: trimmedName,
            parent_id: resolvedParentId,
            description,
          })
        : await createNode({
            name: trimmedName,
            ...(showKey && { key: keyValue }),
            type,
            parent_id: resolvedParentId,
            description,
          });

      if (!result.ok) {
        setError(result.error);
        return;
      }

      onSaved?.(resolvedParentId);
      onClose();
    });
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-1 flex-col">
      <div className="flex flex-1 flex-col gap-2 pt-2">
        <h3 className={SECTION_CLASS}>Properties</h3>

        <FieldRow label="Type" required>
          <Select.Root
            items={nodeTypes}
            value={type}
            disabled={isEdit}
            onValueChange={(value) => {
              if (value) setType(value);
            }}
          >
            <Select.Trigger
              aria-label="Type"
              className={cn(
                FIELD_CLASS,
                "flex h-7 max-w-60 cursor-pointer items-center justify-between gap-2 data-[disabled]:cursor-not-allowed data-[disabled]:opacity-60 data-[disabled]:hover:bg-field",
              )}
            >
              <span className="flex min-w-0 items-center gap-2">
                <ActiveIcon size={16} className="shrink-0 text-neutral-400" />
                <Select.Value className="truncate" />
              </span>
              <Select.Icon className="shrink-0 text-neutral-400">
                <ChevronDown size={16} />
              </Select.Icon>
            </Select.Trigger>
            <Select.Portal>
              <Select.Positioner className="z-50 outline-none" sideOffset={4}>
                <Select.Popup
                  className={cn(POPUP_CLASS, "min-w-[var(--anchor-width)]")}
                >
                  <Select.List className="flex flex-col gap-px">
                    {nodeTypes.map(({ value, label, icon: Icon }) => (
                      <Select.Item
                        key={value}
                        value={value}
                        className={cn(POPUP_ITEM_CLASS, "justify-between pr-1")}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <Icon size={16} className={POPUP_ICON_CLASS} />
                          <Select.ItemText className="truncate">
                            {label}
                          </Select.ItemText>
                        </span>
                        <Select.ItemIndicator className="shrink-0 text-accent">
                          <Checkmark size={16} />
                        </Select.ItemIndicator>
                      </Select.Item>
                    ))}
                  </Select.List>
                </Select.Popup>
              </Select.Positioner>
            </Select.Portal>
          </Select.Root>
        </FieldRow>

        {showKey && (!isEdit || Boolean(keyValue)) && (
          <FieldRow as="label" label="Key" required={!isEdit}>
            <input
              type="text"
              required={!isEdit}
              disabled={isEdit}
              autoFocus={!isEdit}
              autoComplete="off"
              spellCheck={false}
              pattern="[A-Za-z0-9_]+"
              title="Letters, numbers, and underscores only"
              placeholder="signal_key"
              value={keyValue}
              onChange={(e) => setKeyValue(sanitizeChannelKey(e.target.value))}
              className={cn(
                FIELD_CLASS,
                "h-7 font-mono placeholder:text-neutral-500 disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-field",
              )}
            />
          </FieldRow>
        )}

        <FieldRow as="label" label="Name" required>
          <input
            type="text"
            required
            autoFocus={isEdit || !showKey}
            placeholder={
              !isEdit && showKey ? keyValue || "Inherited from key" : undefined
            }
            value={name}
            onChange={(e) => setCustomName(e.target.value)}
            onFocus={(e) => {
              if (!isEdit && customName === null && e.currentTarget.value) {
                e.currentTarget.select();
              }
            }}
            className={cn(FIELD_CLASS, "h-7 placeholder:text-neutral-500")}
          />
        </FieldRow>

        <FieldRow as="label" label="Description">
          <textarea
            name="description"
            rows={2}
            defaultValue={initialNode?.description ?? ""}
            className={cn(FIELD_CLASS, "resize-none py-1")}
          />
        </FieldRow>

        <h3 className={cn(SECTION_CLASS, "mt-2")}>Location</h3>

        <FieldRow
          label="Save in"
          required
          className="min-h-28 flex-1 [contain:size]"
        >
          <div className="flex min-h-0 flex-col gap-2 self-stretch">
            <label
              className={cn(
                FIELD_SURFACE,
                "flex h-7 shrink-0 cursor-text items-center gap-2 px-2 text-neutral-100 hover:bg-field-hover focus-within:outline-1 focus-within:outline-neutral-400",
              )}
            >
              <Search size={16} className="shrink-0 text-neutral-400" />
              <input
                type="text"
                value={parentQuery}
                onChange={(e) => setParentQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && parentQuery) {
                    e.stopPropagation();
                    setParentQuery("");
                  }
                }}
                aria-label="Filter parent"
                className="w-full min-w-0 bg-transparent outline-none"
              />
            </label>

            <ScrollArea className={FIELD_SURFACE} contentClassName="p-1">
              {visibleParent ? (
                <FolderPicker
                  root={visibleParent}
                  openIds={openIds}
                  selectedId={resolvedParentId}
                  onToggle={toggleGroup}
                  onSelect={setParentId}
                />
              ) : (
                <div role="status" className="p-1 text-neutral-400">
                  No matches
                </div>
              )}
            </ScrollArea>
          </div>
        </FieldRow>

        <DialogError message={error} />
      </div>

      <DialogFooter
        submitLabel={isEdit ? "Save" : "Create"}
        disabled={!canSubmit}
        pending={pending}
      />
    </form>
  );
}

export function NodeDialog({
  open,
  session,
  onOpenChange,
  parentTree,
  nodeTypes,
  supportsKey,
  createTitle,
  initialParentId,
  editingNode,
  onSaved,
}: {
  open: boolean;
  session: number;
  onOpenChange: (open: boolean) => void;
  parentTree: FolderNode | null;
  nodeTypes: readonly NodeTypeOption[];
  supportsKey?: boolean;
  createTitle: string;
  initialParentId?: string;
  editingNode?: EditableNode;
  onSaved?: (parentId: string) => void;
}) {
  const title = editingNode ? (
    <>
      Edit <span className="font-bold">{editingNode.name}</span>
    </>
  ) : (
    createTitle
  );

  return (
    <ModalDialog open={open} onOpenChange={onOpenChange} title={title}>
      <NodeForm
        key={session}
        nodeTypes={nodeTypes}
        supportsKey={supportsKey}
        parentTree={parentTree}
        initialParentId={initialParentId}
        initialNode={editingNode}
        onSaved={onSaved}
        onClose={() => onOpenChange(false)}
      />
    </ModalDialog>
  );
}
