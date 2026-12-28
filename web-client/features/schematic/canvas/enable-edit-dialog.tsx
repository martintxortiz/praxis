import { Dialog } from "@kobalte/core/dialog";
import { Show, untrack } from "solid-js";
import { createDialog, DialogFooter, ModalDialog, type DialogProps } from "@/components/ui/dialog";
import type { DraggedChannel } from "@/features/channels/drag";

interface Question {
  readonly confirm: () => void;
  /** Undefined when the user pastes. */
  readonly channels?: readonly DraggedChannel[];
}

/** The dialog, and the function that opens it. */
export function createEnableEditDialog() {
  const [dialog, open] = createDialog<Question>();
  const ask = (confirm: () => void, channels?: readonly DraggedChannel[]) => open({ confirm, channels });
  const element = () => (
    <Show when={dialog()} keyed>
      {({ content, isOpen, close }) => <EnableEditDialog isOpen={isOpen()} onClose={close} question={content} />}
    </Show>
  );
  return { ask, dialog: element };
}

/** Asks before a drop or paste changes a workspace in view mode. Enter confirms, Escape cancels. */
function EnableEditDialog(props: DialogProps & { question: Question }) {
  const { confirm, channels } = untrack(() => props.question);
  const single = channels?.length === 1 ? channels[0].name : null;
  return (
    <ModalDialog isOpen={props.isOpen} onClose={props.onClose} title="Enable edit mode" size="sm">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!props.isOpen) return; // a second press while the dialog fades out
          confirm();
          props.onClose();
        }}
      >
        <Dialog.Description class="px-2 pt-2 text-neutral-300">
          {channels ? (
            <>
              Enable edit mode and drop {single && "channel "}
              <span class="font-medium text-neutral-100">{single ?? `${channels.length} channels`}</span> here?
            </>
          ) : (
            "Enable edit mode and paste the copied parts here?"
          )}
        </Dialog.Description>
        <DialogFooter submitLabel={channels ? "Enable and drop" : "Enable and paste"} onClose={props.onClose} autoFocusSubmit />
      </form>
    </ModalDialog>
  );
}
