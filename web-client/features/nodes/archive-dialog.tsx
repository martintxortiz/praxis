import { Dialog } from "@kobalte/core/dialog";
import { createSignal, Show } from "solid-js";
import type { TreeNode } from "@/components/tree/tree";
import { DialogFooter, ModalDialog, type DialogProps } from "@/components/ui/dialog";
import { CheckboxControl } from "@/components/ui/form-controls";
import { DIALOG_FIELD } from "@/components/ui/styles";
import { showToast } from "@/components/ui/toast";

/** Asks before items are archived. An error that arrives after the dialog was closed is shown as a toast. */
export function ArchiveDialog(
  props: DialogProps & {
    itemName: string;
    nodes: readonly TreeNode[];
    /** Returns what went wrong, or null. */
    onConfirm: (nodes: readonly TreeNode[], includesContents: boolean) => Promise<string | null>;
  },
) {
  const [includesContents, setIncludesContents] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [isPending, setPending] = createSignal(false);
  const single = () => (props.nodes.length === 1 ? props.nodes[0] : null);
  const name = () => single()?.name ?? `${props.nodes.length} items`;
  const hasFolder = () => props.nodes.some((node) => node.isGroup);

  const submit = async (e: SubmitEvent) => {
    e.preventDefault();
    if (isPending()) return;
    setError(null);
    setPending(true);
    const problem = await props.onConfirm(props.nodes, hasFolder() && includesContents());
    setPending(false);
    if (props.isOpen) {
      if (problem) setError(problem);
      else props.onClose();
    } else if (problem) {
      showToast({ type: "error", title: `Couldn’t archive ${name()}`, text: problem });
    }
  };

  return (
    <ModalDialog
      isOpen={props.isOpen}
      onClose={props.onClose}
      title={`Archive ${single()?.isGroup ? "folder" : single() ? props.itemName : name()}`}
      size="sm"
    >
      <form onSubmit={(e) => void submit(e)} class="flex flex-1 flex-col">
        <div class="flex flex-1 flex-col gap-3 px-2 pt-2">
          <Dialog.Description class="text-neutral-300">
            Are you sure you want to archive <span class="font-medium text-neutral-100">{name()}</span>?
          </Dialog.Description>
          <Show when={hasFolder()}>
            <label class="flex w-fit cursor-pointer items-center gap-2 select-none">
              <CheckboxControl value={includesContents()} surface={DIALOG_FIELD} onChange={setIncludesContents} />
              <span class="text-neutral-100">Also archive everything inside</span>
            </label>
          </Show>
        </div>
        <DialogFooter submitLabel="Archive" onClose={props.onClose} message={error()} pending={isPending()} autoFocusSubmit />
      </form>
    </ModalDialog>
  );
}
