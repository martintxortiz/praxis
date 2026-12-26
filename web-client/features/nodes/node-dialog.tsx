"use client";

import { useRouter } from "next/navigation";
import { useId, useState, useTransition, type FormEvent } from "react";
import type { TreeNode } from "@/components/tree/tree";
import { DialogFooter, ModalDialog, useIsOpenRef } from "@/components/ui/dialog";
import { FieldRow, SelectControl } from "@/components/ui/form-controls";
import { DIALOG_FIELD, INPUT, SECTION_HEADER } from "@/components/ui/styles";
import { showToast, type ToastOptions } from "@/components/ui/toast";
import { cn } from "@/lib/cn";
import { CONNECTION_LOST } from "@/lib/result";
import { itemPath } from "@/lib/routes";
import { createNode, moveNodes, updateNode } from "./actions";
import { FolderPicker, hasFolder, type RootFolder } from "./folder-picker";
import { hasUnit, isChannelKey, isChannelType, toChannelKey, type DataType, type Node, type NodeType, type Priority, type TreeName } from "./node";
import { DATA_TYPE_OPTIONS, NODE_TREES, NODE_TYPES, PRIORITY_OPTIONS, typeOptions } from "./node-trees";

const TEXT_FIELD = cn(DIALOG_FIELD, INPUT);
const HEADING = cn(SECTION_HEADER, "bg-surface-section");

/** Only after an edit: a new item shows up in the tree, but a new description, unit or priority shows nowhere. */
export function updatedToast(treeName: TreeName, type: NodeType, name: string): ToastOptions {
  const { itemName } = NODE_TREES[treeName];
  const kind = type === "COMMAND" || type === "GROUP" ? NODE_TYPES[type].label : itemName[0].toUpperCase() + itemName.slice(1);
  return { type: "success", text: `${kind} ${name} updated.` };
}
export const notSavedToast = (verb: "save" | "create", name: string, error: string): ToastOptions => ({
  type: "error",
  title: `Couldn’t ${verb} ${name}`,
  text: error,
});
export const notGroupedToast = (name: string, error: string): ToastOptions => ({
  type: "error",
  title: `${name} was created, but not everything was moved into it`,
  text: error,
});

/** Creates a node, edits an existing one, or puts existing ones in a new group. */
export function NodeDialog({
  isOpen,
  onOpenChange,
  treeName,
  root,
  edited,
  grouped,
  parentId: initialParentId = edited?.parentId ?? root.id,
  onSaved,
}: {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  treeName: TreeName;
  root: RootFolder;
  edited?: Node;
  /** Items to put in the new node, which is then always a group. */
  grouped?: readonly TreeNode[];
  parentId?: string;
  /** `createdId` is only there for new nodes. */
  onSaved: (parentId: string, createdId?: string) => void;
}) {
  const id = useId();
  const router = useRouter();
  const { tab, hasPages } = NODE_TREES[treeName];
  const options = typeOptions(treeName);
  const [type, setType] = useState<NodeType>(grouped ? "GROUP" : edited && edited.type !== "ROOT" ? edited.type : options[0].value);
  // Null until the user chooses, so that the suggestion follows the type.
  const [chosenDataType, setDataType] = useState<DataType | null>(edited?.dataType ?? null);
  const [priority, setPriority] = useState<Priority>(edited?.priority ?? "normal");
  const [chosenParentId, setParentId] = useState(initialParentId);
  // Null until the user types, so that the suggestions follow the chosen type.
  const [typedKey, setTypedKey] = useState(edited ? edited.key : null);
  const [typedName, setTypedName] = useState(edited ? edited.name : null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startSaving] = useTransition();
  const isOpenRef = useIsOpenRef(isOpen);

  const dataType = chosenDataType ?? (type === "COMMAND" ? "bool" : "float");
  const typeLabel = NODE_TYPES[type].label;
  /** The key of a channel is also its name. Channels that were made without a key only have a name. */
  const hasKey = isChannelType(type) && (!edited || edited.key !== "");
  const key = typedKey ?? toChannelKey(`untitled_${typeLabel.toLowerCase()}`);
  const name = hasKey ? key : (typedName ?? `Untitled ${typeLabel}`);
  const excludedIds = edited ? [edited.id] : grouped?.map((node) => node.id);
  // The folder may have been removed while the dialog was open.
  const parentId = hasFolder(root, chosenParentId, excludedIds) ? chosenParentId : root.id;
  const canSave = name.trim() !== "" && (Boolean(edited) || !hasKey || isChannelKey(key)) && !isPending;

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!canSave) return;
    const data = new FormData(e.currentTarget);
    const form = { name, parentId, description: String(data.get("description")), unit: String(data.get("unit") ?? ""), dataType, priority };
    setError(null);
    startSaving(async () => {
      const saving = edited ? updateNode(edited.id, form) : createNode({ ...form, type, key });
      const result = await saving.catch(() => CONNECTION_LOST);
      if (!result.ok) {
        if (isOpenRef.current) setError(result.error);
        else showToast(notSavedToast(edited ? "save" : "create", name, result.error));
        return;
      }
      if (grouped && result.value) {
        const moved = await moveNodes(
          grouped.map((node) => node.id),
          result.value,
        ).catch(() => CONNECTION_LOST);
        // The group exists by now, so trying again here would make a second one.
        if (!moved.ok) showToast(notGroupedToast(name, moved.error));
      }
      if (edited) showToast(updatedToast(treeName, type, name));
      onSaved(parentId, result.value);
      // Whoever closed the dialog in the meantime went on with something else.
      if (result.value && type !== "GROUP" && hasPages && isOpenRef.current) router.push(itemPath(tab, result.value));
      if (isOpenRef.current) onOpenChange(false); // Otherwise this could close a dialog that was opened later.
    });
  };

  const title = edited ? (
    <>
      Edit <span className="font-bold">{edited.name}</span>
    </>
  ) : grouped ? (
    <>
      Group <span className="font-bold">{grouped.length === 1 ? grouped[0].name : `${grouped.length} items`}</span>
    </>
  ) : (
    `Create new ${NODE_TREES[treeName].itemName}`
  );

  return (
    <ModalDialog open={isOpen} onOpenChange={onOpenChange} title={title}>
      <form onSubmit={submit} className="flex flex-1 flex-col">
        <div className="flex flex-1 flex-col gap-2 pt-2">
          <h3 className={HEADING}>Properties</h3>
          <FieldRow label="Type" id={`${id}type`} isRequired>
            <SelectControl
              id={`${id}type`}
              label="Type"
              options={options}
              value={type}
              disabled={Boolean(edited ?? grouped)}
              surface={DIALOG_FIELD}
              onChange={setType}
            />
          </FieldRow>
          {isChannelType(type) && (
            <FieldRow label="Data type" id={`${id}data-type`} isRequired>
              <SelectControl
                id={`${id}data-type`}
                label="Data type"
                options={DATA_TYPE_OPTIONS}
                value={dataType}
                disabled={Boolean(edited?.dataType)}
                surface={DIALOG_FIELD}
                onChange={setDataType}
              />
            </FieldRow>
          )}
          <FieldRow label="Name" id={`${id}name`} isRequired={!hasKey || !edited}>
            <input
              id={`${id}name`}
              type="text"
              required
              disabled={hasKey && Boolean(edited)}
              data-autofocus
              autoComplete="off"
              spellCheck={!hasKey}
              value={name}
              onChange={(e) => (hasKey ? setTypedKey(toChannelKey(e.target.value)) : setTypedName(e.target.value))}
              onFocus={(e) => (hasKey ? typedKey : typedName) === null && e.currentTarget.select()} // Typing replaces a suggestion.
              className={cn(TEXT_FIELD, "h-7", hasKey && "font-mono")}
            />
          </FieldRow>
          {hasUnit(type, dataType) && (
            <FieldRow label="Unit" id={`${id}unit`}>
              <input
                id={`${id}unit`}
                type="text"
                name="unit"
                autoComplete="off"
                spellCheck={false}
                defaultValue={edited?.unit}
                className={cn(TEXT_FIELD, "h-7")}
              />
            </FieldRow>
          )}
          {type === "COMMAND" && (
            <FieldRow label="Priority" id={`${id}priority`}>
              <SelectControl
                id={`${id}priority`}
                label="Priority"
                options={PRIORITY_OPTIONS}
                value={priority}
                surface={DIALOG_FIELD}
                onChange={setPriority}
              />
            </FieldRow>
          )}
          <FieldRow label="Description" id={`${id}description`}>
            <textarea
              id={`${id}description`}
              name="description"
              rows={2}
              defaultValue={edited?.description}
              className={cn(TEXT_FIELD, "resize-none py-1")}
            />
          </FieldRow>

          <h3 className={cn(HEADING, "mt-2")}>Location</h3>
          <FieldRow label="Save in" isRequired className="min-h-28 flex-1 [contain:size]">
            <FolderPicker root={root} value={parentId} excludedIds={excludedIds} onChange={setParentId} />
          </FieldRow>
        </div>
        <DialogFooter submitLabel={edited ? "Save" : "Create"} message={error} disabled={!canSave} pending={isPending} />
      </form>
    </ModalDialog>
  );
}
