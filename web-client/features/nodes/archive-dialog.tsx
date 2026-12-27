"use client";

import { Dialog } from "@base-ui/react/dialog";
import { useState, useTransition, type FormEvent } from "react";
import type { TreeNode } from "@/components/tree/tree";
import { DialogFooter, ModalDialog, useIsOpenRef } from "@/components/ui/dialog";
import { CheckboxControl } from "@/components/ui/form-controls";
import { DIALOG_FIELD } from "@/components/ui/styles";
import { showToast } from "@/components/ui/toast";

/** Asks before items are archived. An error that arrives after the dialog was closed is shown as a toast. */
export function ArchiveDialog({
  isOpen,
  onOpenChange,
  itemName,
  nodes,
  onConfirm,
}: {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  itemName: string;
  nodes: readonly TreeNode[];
  /** Returns what went wrong, or null. */
  onConfirm: (nodes: readonly TreeNode[], includesContents: boolean) => Promise<string | null>;
}) {
  const [includesContents, setIncludesContents] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startArchive] = useTransition();
  const isOpenRef = useIsOpenRef(isOpen);
  const single = nodes.length === 1 ? nodes[0] : null;
  const hasFolder = nodes.some((node) => node.isGroup);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    startArchive(async () => {
      const problem = await onConfirm(nodes, hasFolder && includesContents);
      if (isOpenRef.current) {
        if (problem) setError(problem);
        else onOpenChange(false);
      } else if (problem) {
        showToast({ type: "error", title: `Couldn’t archive ${single ? single.name : `${nodes.length} items`}`, text: problem });
      }
    });
  };

  return (
    <ModalDialog
      open={isOpen}
      onOpenChange={onOpenChange}
      title={`Archive ${single ? (single.isGroup ? "folder" : itemName) : `${nodes.length} items`}`}
      size="sm"
    >
      <form onSubmit={submit} className="flex flex-1 flex-col">
        <div className="flex flex-1 flex-col gap-3 px-2 pt-2">
          <Dialog.Description className="text-neutral-300">
            Are you sure you want to archive <span className="font-medium text-neutral-100">{single ? single.name : `${nodes.length} items`}</span>?
          </Dialog.Description>
          {hasFolder && (
            <label className="flex w-fit cursor-pointer items-center gap-2 select-none">
              <CheckboxControl value={includesContents} surface={DIALOG_FIELD} onChange={setIncludesContents} />
              <span className="text-neutral-100">Also archive everything inside</span>
            </label>
          )}
        </div>
        <DialogFooter submitLabel="Archive" message={error} pending={isPending} autoFocusSubmit />
      </form>
    </ModalDialog>
  );
}
