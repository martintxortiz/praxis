"use client";

import { Dialog } from "@base-ui/react/dialog";
import { DialogFooter, ModalDialog } from "@/components/ui/dialog";
import type { DraggedChannel } from "@/features/channels/drag";

/** Asks before a drop or paste changes a schematic in view mode. Enter confirms, Escape cancels. */
export function EnableEditDialog({
  isOpen,
  onOpenChange,
  channels,
  onConfirm,
}: {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  channels?: readonly DraggedChannel[];
  onConfirm: () => void;
}) {
  const single = channels?.length === 1 ? channels[0].name : null;
  return (
    <ModalDialog open={isOpen} onOpenChange={onOpenChange} title="Enable edit mode" size="sm">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!isOpen) return; // a second press while the dialog fades out
          onConfirm();
          onOpenChange(false);
        }}
      >
        <Dialog.Description className="px-2 pt-2 text-neutral-300">
          {channels ? (
            <>
              Enable edit mode and drop {single && "channel "}
              <span className="font-medium text-neutral-100">{single ?? `${channels.length} channels`}</span> here?
            </>
          ) : (
            "Enable edit mode and paste the copied parts here?"
          )}
        </Dialog.Description>
        <DialogFooter submitLabel={channels ? "Enable and drop" : "Enable and paste"} autoFocusSubmit />
      </form>
    </ModalDialog>
  );
}
