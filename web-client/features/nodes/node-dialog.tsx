"use client";

import { useState, useTransition, type FormEvent, type ReactNode } from "react";
import { DialogError, DialogFooter, ModalDialog } from "@/components/ui/dialog";
import { SelectControl } from "@/components/ui/form-controls";
import { DIALOG_FIELD, FOCUS_RING, SECTION_HEADER } from "@/components/ui/styles";
import { cn } from "@/lib/cn";
import { createNode, updateNode } from "./actions";
import { FolderPicker, hasFolder, type RootFolder } from "./folder-picker";
import { hasUnit, isChannelKey, isChannelType, toChannelKey, type Node, type NodeType, type TreeName } from "./node";
import { NODE_TREES, NODE_TYPES, typeOptions } from "./node-trees";

const INPUT = cn(DIALOG_FIELD, FOCUS_RING, "min-w-0 w-full px-2 text-neutral-100");
const HEADING = cn(SECTION_HEADER, "bg-surface-section");

/** Creates a node, or edits an existing one. */
export function NodeDialog({
  isOpen,
  onOpenChange,
  treeName,
  root,
  edited,
  parentId: initialParentId = edited?.parentId ?? root.id,
  onSaved,
}: {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  treeName: TreeName;
  root: RootFolder;
  edited?: Node;
  parentId?: string;
  onSaved: (parentId: string) => void;
}) {
  const options = typeOptions(treeName);
  const [type, setType] = useState<NodeType>(edited && edited.type !== "ROOT" ? edited.type : options[0].value);
  const [chosenParentId, setParentId] = useState(initialParentId);
  // Null until the user types, so that the suggestions follow the chosen type.
  const [typedKey, setTypedKey] = useState(edited ? edited.key : null);
  const [typedName, setTypedName] = useState(edited ? edited.name : null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startSaving] = useTransition();

  const typeLabel = NODE_TYPES[type].label;
  /** The key of a channel is also its name. Channels that were made without a key only have a name. */
  const hasKey = isChannelType(type) && (!edited || edited.key !== "");
  const key = typedKey ?? toChannelKey(`untitled_${typeLabel.toLowerCase()}`);
  const name = hasKey ? key : (typedName ?? `Untitled ${typeLabel}`);
  // The folder may have been removed while the dialog was open.
  const parentId = hasFolder(root, chosenParentId, edited?.id) ? chosenParentId : root.id;
  const canSave = name.trim() !== "" && (Boolean(edited) || !hasKey || isChannelKey(key)) && !isPending;

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!canSave) return;
    const data = new FormData(e.currentTarget);
    const form = { name, parentId, description: String(data.get("description")), unit: String(data.get("unit") ?? "") };
    setError(null);
    startSaving(async () => {
      const saving = edited ? updateNode(edited.id, form) : createNode({ ...form, type, key });
      const result = await saving.catch(() => ({ ok: false, error: "Couldn’t reach the server." }) as const);
      if (!result.ok) return setError(result.error);
      onSaved(parentId);
      onOpenChange(false);
    });
  };

  const title = edited ? (
    <>
      Edit <span className="font-bold">{edited.name}</span>
    </>
  ) : (
    `Create new ${NODE_TREES[treeName].itemName}`
  );
  /** Selects a suggested value, so that typing replaces it. */
  const selectIf = (isSuggestion: boolean) => (e: { currentTarget: HTMLInputElement }) => isSuggestion && e.currentTarget.select();

  return (
    <ModalDialog open={isOpen} onOpenChange={onOpenChange} title={title}>
      <form onSubmit={submit} className="flex flex-1 flex-col">
        <div className="flex flex-1 flex-col gap-2 pt-2">
          <h3 className={HEADING}>Properties</h3>
          <Row label="Type" isRequired>
            <SelectControl
              label="Type"
              options={options}
              value={type}
              disabled={Boolean(edited)}
              className={cn(DIALOG_FIELD, "max-w-60 data-[disabled]:hover:bg-field")}
              onChange={setType}
            />
          </Row>
          {hasKey ? (
            <Row as="label" label="Name" isRequired={!edited}>
              <input
                type="text"
                required
                disabled={Boolean(edited)}
                autoFocus
                autoComplete="off"
                spellCheck={false}
                value={key}
                onChange={(e) => setTypedKey(toChannelKey(e.target.value))}
                onFocus={selectIf(typedKey === null)}
                className={cn(INPUT, "h-7 font-mono disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-field")}
              />
            </Row>
          ) : (
            <Row as="label" label="Name" isRequired>
              <input
                type="text"
                required
                autoFocus
                value={name}
                onChange={(e) => setTypedName(e.target.value)}
                onFocus={selectIf(typedName === null)}
                className={cn(INPUT, "h-7")}
              />
            </Row>
          )}
          {hasUnit(type) && (
            <Row as="label" label="Unit">
              <input type="text" name="unit" autoComplete="off" spellCheck={false} defaultValue={edited?.unit} className={cn(INPUT, "h-7")} />
            </Row>
          )}
          <Row as="label" label="Description">
            <textarea name="description" rows={2} defaultValue={edited?.description} className={cn(INPUT, "resize-none py-1")} />
          </Row>

          <h3 className={cn(HEADING, "mt-2")}>Location</h3>
          <Row label="Save in" isRequired className="min-h-28 flex-1 [contain:size]">
            <FolderPicker root={root} value={parentId} excludedId={edited?.id} onChange={setParentId} />
          </Row>
          <DialogError message={error} />
        </div>
        <DialogFooter submitLabel={edited ? "Save" : "Create"} disabled={!canSave} pending={isPending} />
      </form>
    </ModalDialog>
  );
}

function Row({
  as: Tag = "div",
  label,
  isRequired,
  className,
  children,
}: {
  as?: "div" | "label";
  label: string;
  isRequired?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Tag className={cn("grid grid-cols-[max(6rem,26%)_minmax(0,1fr)] items-start gap-2 pl-2", className)}>
      <span className="flex h-7 items-center justify-between text-neutral-300">
        {label}
        {isRequired && (
          <span aria-hidden="true" className="text-accent">
            *
          </span>
        )}
      </span>
      {children}
    </Tag>
  );
}
