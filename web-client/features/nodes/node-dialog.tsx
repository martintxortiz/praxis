import { createSignal, createUniqueId, Show, untrack } from "solid-js";
import type { TreeNode } from "@/components/tree/tree";
import { DialogFooter, ModalDialog, type DialogProps } from "@/components/ui/dialog";
import { FieldRow } from "@/components/ui/form-controls";
import { SelectControl } from "@/components/ui/select-control";
import { DIALOG_FIELD, INPUT, SECTION_HEADER } from "@/components/ui/styles";
import { showToast, type ToastOptions } from "@/components/ui/toast";
import { cn } from "@/lib/cn";
import { CONNECTION_LOST } from "@/lib/result";
import { navigate } from "@/lib/router";
import { itemPath } from "@/lib/routes";
import { createNode, moveNodes, updateNode } from "./actions";
import { FolderPicker, hasFolder, type RootFolder } from "./folder-picker";
import { hasUnit, isChannelKey, isChannelType, toChannelKey, type DataType, type Node, type NodeType, type Priority, type TreeName } from "./node";
import { DATA_TYPE_OPTIONS, NODE_TREES, NODE_TYPES, PRIORITY_OPTIONS, typeOptions } from "./node-trees";

const TEXT_FIELD = cn(DIALOG_FIELD, INPUT);
const HEADING = cn(SECTION_HEADER, "bg-surface-section");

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

export interface NodeDialogTask {
  readonly edited?: Node;
  readonly grouped?: readonly TreeNode[];
  readonly parentId?: string;
}

export function NodeDialog(
  props: DialogProps & {
    treeName: TreeName;
    root: RootFolder;
    task: NodeDialogTask;
    onSaved: (parentId: string, createdId?: string) => void;
  },
) {
  const id = createUniqueId();
  const treeName = untrack(() => props.treeName);
  const task = untrack(() => props.task);
  const { edited, grouped } = task;
  const { tab, hasPages, itemName } = NODE_TREES[treeName];
  const options = typeOptions(treeName);
  const excludedIds = edited ? [edited.id] : grouped?.map((node) => node.id);

  const [type, setType] = createSignal<NodeType>(grouped ? "GROUP" : edited && edited.type !== "ROOT" ? edited.type : options[0].value);
  const [chosenDataType, setDataType] = createSignal<DataType | undefined>(edited?.dataType ?? undefined);
  const [typedKey, setTypedKey] = createSignal(edited?.key);
  const [typedName, setTypedName] = createSignal(edited?.name);
  const [priority, setPriority] = createSignal<Priority>(edited?.priority ?? "normal");
  const [chosenParentId, setParentId] = createSignal(task.parentId ?? edited?.parentId);
  const [error, setError] = createSignal<string | null>(null);
  const [isPending, setPending] = createSignal(false);

  const dataType = () => chosenDataType() ?? (type() === "COMMAND" ? "bool" : "float");
  const hasKey = () => isChannelType(type()) && edited?.key !== "";
  const key = () => typedKey() ?? toChannelKey(`untitled_${NODE_TYPES[type()].label.toLowerCase()}`);
  const name = () => (hasKey() ? key() : (typedName() ?? `Untitled ${NODE_TYPES[type()].label}`));
  const parentId = () => {
    const chosen = chosenParentId();
    return chosen && hasFolder(props.root, chosen, excludedIds) ? chosen : props.root.id;
  };
  const canSave = () => name().trim() !== "" && (Boolean(edited) || !hasKey() || isChannelKey(key())) && !isPending();

  const rename = (input: HTMLInputElement) => {
    if (!hasKey()) return setTypedName(input.value);
    const next = toChannelKey(input.value);
    if (next !== input.value) input.value = next;
    setTypedKey(next);
  };

  const save = async (form: HTMLFormElement) => {
    const data = new FormData(form);
    const input = {
      name: name(),
      parentId: parentId(),
      description: String(data.get("description")),
      unit: String(data.get("unit") ?? ""),
      dataType: dataType(),
      priority: priority(),
    };
    const saving = edited ? updateNode(edited.id, input) : createNode({ ...input, type: type(), key: key() });
    const result = await saving.catch(() => CONNECTION_LOST);
    if (!result.ok) {
      if (props.isOpen) setError(result.error);
      else showToast(notSavedToast(edited ? "save" : "create", input.name, result.error));
      return;
    }
    if (grouped && result.value) {
      const ids = grouped.map((node) => node.id);
      const moved = await moveNodes(ids, result.value).catch(() => CONNECTION_LOST);
      if (!moved.ok) showToast(notGroupedToast(input.name, moved.error));
    }
    if (edited) showToast(updatedToast(treeName, type(), input.name));
    props.onSaved(input.parentId, result.value);
    if (!props.isOpen) return;
    if (result.value && type() !== "GROUP" && hasPages) navigate(itemPath(tab, result.value));
    props.onClose();
  };

  const submit = async (e: SubmitEvent & { readonly currentTarget: HTMLFormElement }) => {
    e.preventDefault();
    if (!canSave()) return;
    setError(null);
    setPending(true);
    await save(e.currentTarget);
    setPending(false);
  };

  const subject = edited?.name ?? (grouped?.length === 1 ? grouped[0].name : grouped && `${grouped.length} items`);

  return (
    <ModalDialog
      isOpen={props.isOpen}
      onClose={props.onClose}
      title={
        <Show when={subject !== undefined} fallback={`Create new ${itemName}`}>
          {edited ? "Edit" : "Group"} <span class="font-bold">{subject}</span>
        </Show>
      }
    >
      <form onSubmit={(e) => void submit(e)} class="flex flex-1 flex-col">
        <div class="flex flex-1 flex-col gap-2 pt-2">
          <h3 class={HEADING}>Properties</h3>
          <FieldRow label="Type" id={`${id}type`} isRequired>
            <SelectControl
              id={`${id}type`}
              label="Type"
              options={options}
              value={type()}
              disabled={Boolean(edited ?? grouped)}
              surface={DIALOG_FIELD}
              onChange={setType}
            />
          </FieldRow>
          <Show when={isChannelType(type())}>
            <FieldRow label="Data type" id={`${id}data-type`} isRequired>
              <SelectControl
                id={`${id}data-type`}
                label="Data type"
                options={DATA_TYPE_OPTIONS}
                value={dataType()}
                disabled={Boolean(edited?.dataType)}
                surface={DIALOG_FIELD}
                onChange={setDataType}
              />
            </FieldRow>
          </Show>
          <FieldRow label="Name" id={`${id}name`} isRequired={!hasKey() || !edited}>
            <input
              id={`${id}name`}
              type="text"
              required
              disabled={hasKey() && Boolean(edited)}
              data-autofocus=""
              autocomplete="off"
              spellcheck={hasKey() ? "false" : "true"}
              value={name()}
              onInput={(e) => rename(e.currentTarget)}
              onFocus={(e) => {
                if ((hasKey() ? typedKey() : typedName()) === undefined) e.currentTarget.select();
              }}
              class={cn(TEXT_FIELD, "h-7", hasKey() && "font-mono")}
            />
          </FieldRow>
          <Show when={hasUnit(type(), dataType())}>
            <FieldRow label="Unit" id={`${id}unit`}>
              <input
                id={`${id}unit`}
                type="text"
                name="unit"
                autocomplete="off"
                spellcheck="false"
                defaultValue={edited?.unit ?? ""}
                class={cn(TEXT_FIELD, "h-7")}
              />
            </FieldRow>
          </Show>
          <Show when={type() === "COMMAND"}>
            <FieldRow label="Priority" id={`${id}priority`}>
              <SelectControl
                id={`${id}priority`}
                label="Priority"
                options={PRIORITY_OPTIONS}
                value={priority()}
                surface={DIALOG_FIELD}
                onChange={setPriority}
              />
            </FieldRow>
          </Show>
          <FieldRow label="Description" id={`${id}description`}>
            <textarea
              id={`${id}description`}
              name="description"
              rows={2}
              defaultValue={edited?.description ?? ""}
              class={cn(TEXT_FIELD, "resize-none py-1")}
            />
          </FieldRow>

          <h3 class={cn(HEADING, "mt-2")}>Location</h3>
          <FieldRow label="Save in" isRequired class="min-h-28 flex-1 [contain:size]">
            <FolderPicker root={props.root} value={parentId()} excludedIds={excludedIds} onChange={setParentId} />
          </FieldRow>
        </div>
        <DialogFooter
          submitLabel={edited ? "Save" : "Create"}
          onClose={props.onClose}
          message={error()}
          disabled={!canSave()}
          pending={isPending()}
        />
      </form>
    </ModalDialog>
  );
}
