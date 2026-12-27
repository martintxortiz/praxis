"use client";

import { Dialog } from "@base-ui/react/dialog";
import { useCallback, useState } from "react";
import { DialogFooter, ModalDialog } from "@/components/ui/dialog";
import type { DraggedChannel } from "@/features/channels/drag";

/** The dialog, and the function that opens it. Leave out the channels when the user pastes. */
export function useEnableEditDialog() {
  /** Keep the description while the dialog fades out, but release the pending action on close. */
  const [asked, setAsked] = useState<{ readonly channels?: readonly DraggedChannel[]; readonly confirm: (() => void) | null } | null>(null);
  const ask = useCallback((confirm: () => void, channels?: readonly DraggedChannel[]) => setAsked({ channels, confirm }), []);
  const dialog = asked && (
    <EnableEditDialog
      isOpen={asked.confirm !== null}
      onOpenChange={(isOpen) => {
        if (!isOpen) setAsked({ ...asked, confirm: null });
      }}
      channels={asked.channels}
      onConfirm={() => asked.confirm?.()}
    />
  );
  return { ask, dialog };
}

/** Asks before a drop or paste changes a workspace in view mode. Enter confirms, Escape cancels. */
function EnableEditDialog({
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
