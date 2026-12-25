"use client";

import { ChevronRight, Folder, Search } from "@carbon/icons-react";
import { useMemo, useState, useTransition, type FormEvent, type ReactNode } from "react";
import { DialogError, DialogFooter, ModalDialog } from "@/components/ui/dialog";
import { SelectControl } from "@/components/ui/form-controls";
import { ScrollArea } from "@/components/ui/scroll-area";
import { TreeBranch, treeRowPadding } from "@/components/ui/tree-row";
import { cn } from "@/lib/cn";
import { createNode, updateNode } from "@/lib/node-actions";
import {
  deriveNodeFormState,
  sanitizeChannelKey,
  type AnyCreatableNodeType,
  type EditableNode,
} from "@/lib/nodes";
import { filterFolderTree, hasFolder, type FolderNode } from "@/lib/tree";
import { FOCUS_RING } from "@/lib/ui";
import type { NodeTypeOption } from "./config";

const SECTION_CLASS =
  "flex h-7 shrink-0 items-center bg-surface-section px-2 text-xs leading-none text-neutral-400 uppercase";
const FIELD_SURFACE = "rounded-[2px] bg-field hover:bg-field-hover";
const FIELD_CLASS = cn(FIELD_SURFACE, FOCUS_RING, "min-w-0 w-full px-2 text-neutral-100");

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
    <Tag className={cn("grid grid-cols-[max(6rem,26%)_minmax(0,1fr)] items-start gap-2 pl-2", className)}>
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

type NodeFormProps = {
  nodeTypes: readonly NodeTypeOption[];
  supportsKey?: boolean;
  parentTree: FolderNode | null;
  initialParentId?: string;
  editingNode?: EditableNode;
  onSaved?: (parentId: string) => void;
};

function NodeForm({
  nodeTypes,
  supportsKey,
  parentTree,
  initialParentId,
  editingNode,
  onSaved,
  onClose,
}: NodeFormProps & { onClose: () => void }) {
  const isEdit = Boolean(editingNode);
  const rootId = parentTree?.id ?? "";
  const [type, setType] = useState<AnyCreatableNodeType>(editingNode?.type ?? nodeTypes[0].value);
  const [parentId, setParentId] = useState(editingNode?.parent_id ?? initialParentId ?? rootId);
  const [parentQuery, setParentQuery] = useState("");
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [customKey, setCustomKey] = useState<string | null>(editingNode ? (editingNode.key ?? "") : null);
  const [customName, setCustomName] = useState<string | null>(editingNode?.name ?? null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const resolvedParentId = hasFolder(parentTree, parentId) ? parentId : rootId;
  const activeType = nodeTypes.find((item) => item.value === type) ?? nodeTypes[0];
  const form = deriveNodeFormState({
    type,
    typeLabel: activeType.label,
    supportsKey,
    isEdit,
    customKey,
    customName,
    parentId: resolvedParentId,
    pending,
  });

  const isSearching = parentQuery.trim().length > 0;
  const visibleParent = useMemo(() => filterFolderTree(parentTree, parentQuery), [parentTree, parentQuery]);

  const toggleGroup = (id: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const renderFolders = (nodes: readonly FolderNode[], depth = 0): ReactNode => {
    const paddingLeft = treeRowPadding(depth, 4);
    const guideLeft = paddingLeft + 8;

    return nodes.map((node) => {
      const isOpen = isSearching || !collapsed.has(node.id);
      const hasChildren = node.children.length > 0;
      const selected = resolvedParentId === node.id;
      const hasSelected = !selected && hasFolder(node, resolvedParentId);
      const highlighted = selected || hasSelected;

      return (
        <div key={node.id} className="flex flex-col gap-px">
          <div
            className={cn(
              "relative flex h-6.5 items-center gap-0.5 rounded-[2px] pr-1 text-[13px]",
              selected
                ? "bg-surface-active text-white"
                : hasSelected
                  ? "text-white hover:bg-surface-hover"
                  : "text-neutral-400 hover:bg-surface-hover hover:text-neutral-200",
            )}
            style={{ paddingLeft }}
          >
            {hasChildren ? (
              <button
                type="button"
                aria-expanded={isOpen}
                aria-label={`${isOpen ? "Collapse" : "Expand"} ${node.name}`}
                onClick={() => toggleGroup(node.id)}
                className={cn(
                  "flex h-full w-4 shrink-0 cursor-pointer items-center justify-center",
                  FOCUS_RING,
                  highlighted ? "text-white" : "text-neutral-500 hover:text-neutral-200",
                )}
              >
                <ChevronRight size={16} className={cn("shrink-0", isOpen && "rotate-90")} />
              </button>
            ) : (
              <span aria-hidden="true" className="w-4 shrink-0" />
            )}

            <button
              type="button"
              onClick={() => setParentId(node.id)}
              aria-current={selected ? "true" : undefined}
              className={cn("flex h-full min-w-0 flex-1 cursor-pointer select-none items-center gap-2 text-left", FOCUS_RING)}
            >
              <Folder size={16} className={cn("shrink-0", highlighted ? "text-white" : "text-neutral-400")} />
              <span className="truncate">{node.name}</span>
            </button>
          </div>

          {hasChildren && isOpen && (
            <TreeBranch guideLeft={guideLeft}>{renderFolders(node.children, depth + 1)}</TreeBranch>
          )}
        </div>
      );
    });
  };

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!form.canSubmit) return;
    const description = String(new FormData(e.currentTarget).get("description") ?? "");
    setError(null);

    startTransition(async () => {
      const result = editingNode
        ? await updateNode({ id: editingNode.id, name: form.trimmedName, parent_id: resolvedParentId, description })
        : await createNode({
            name: form.trimmedName,
            ...(form.showKey && { key: form.keyValue }),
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
          <SelectControl
            ariaLabel="Type"
            items={nodeTypes}
            value={type}
            disabled={isEdit}
            triggerClassName={cn(FIELD_SURFACE, "max-w-60 data-[disabled]:hover:bg-field")}
            onChange={setType}
          />
        </FieldRow>

        {form.showKey && (!isEdit || Boolean(form.keyValue)) && (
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
              value={form.keyValue}
              onChange={(e) => {
                const next = sanitizeChannelKey(e.target.value);
                if (customKey !== null || next !== form.defaultKey) setCustomKey(next);
              }}
              onFocus={(e) => {
                if (!isEdit && customKey === null && e.currentTarget.value) e.currentTarget.select();
              }}
              className={cn(
                FIELD_CLASS,
                "h-7 font-mono disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-field",
              )}
            />
          </FieldRow>
        )}

        <FieldRow as="label" label="Name" required>
          <input
            type="text"
            required
            autoFocus={isEdit || !form.showKey}
            value={form.name}
            onChange={(e) => setCustomName(e.target.value)}
            onFocus={(e) => {
              if (!isEdit && customName === null && e.currentTarget.value) e.currentTarget.select();
            }}
            className={cn(FIELD_CLASS, "h-7")}
          />
        </FieldRow>

        <FieldRow as="label" label="Description">
          <textarea
            name="description"
            rows={2}
            defaultValue={editingNode?.description ?? ""}
            className={cn(FIELD_CLASS, "resize-none py-1")}
          />
        </FieldRow>

        <h3 className={cn(SECTION_CLASS, "mt-2")}>Location</h3>

        <FieldRow label="Save in" required className="min-h-28 flex-1 [contain:size]">
          <div className="flex min-h-0 flex-col gap-2 self-stretch">
            <label
              className={cn(
                FIELD_SURFACE,
                "flex h-7 shrink-0 cursor-text items-center gap-2 px-2 text-neutral-100 focus-within:outline-1 focus-within:outline-neutral-400",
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

            <ScrollArea className="rounded-[2px] bg-field" contentClassName="p-1">
              {visibleParent ? (
                renderFolders([visibleParent])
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

      <DialogFooter submitLabel={isEdit ? "Save" : "Create"} disabled={!form.canSubmit} pending={pending} />
    </form>
  );
}

export function NodeDialog({
  open,
  session,
  onOpenChange,
  createTitle,
  ...formProps
}: NodeFormProps & {
  open: boolean;
  session: number;
  onOpenChange: (open: boolean) => void;
  createTitle: string;
}) {
  const title = formProps.editingNode ? (
    <>
      Edit <span className="font-bold">{formProps.editingNode.name}</span>
    </>
  ) : (
    createTitle
  );

  return (
    <ModalDialog open={open} onOpenChange={onOpenChange} title={title}>
      <NodeForm key={session} {...formProps} onClose={() => onOpenChange(false)} />
    </ModalDialog>
  );
}
