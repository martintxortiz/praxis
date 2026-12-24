"use client";

import { Checkbox } from "@base-ui/react/checkbox";
import { Dialog } from "@base-ui/react/dialog";
import { Checkmark } from "@carbon/icons-react";
import { useState, useTransition, type FormEvent } from "react";
import { DialogError, DialogFooter, ModalDialog } from "@/components/ui/dialog";
import { cn } from "@/lib/cn";
import { isGroup, type TreeNode } from "@/lib/tree";
import { FOCUS_RING } from "@/lib/ui";

function ArchiveForm({
  nodes,
  onConfirm,
  onClose,
}: {
  nodes: readonly TreeNode[];
  onConfirm: (recursive: boolean) => Promise<string | null>;
  onClose: () => void;
}) {
  const [recursive, setRecursive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const hasFolder = nodes.some(isGroup);
  const single = nodes.length === 1 ? nodes[0] : null;

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (nodes.length === 0 || pending) return;
    setError(null);
    startTransition(async () => {
      const err = await onConfirm(hasFolder && recursive);
      if (err) setError(err);
      else onClose();
    });
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-1 flex-col">
      <div className="flex flex-1 flex-col gap-3 px-2 pt-2">
        <Dialog.Description className="text-neutral-300">
          Are you sure you want to archive{" "}
          <span className="font-medium text-neutral-100">
            {single ? single.name : `${nodes.length} items`}
          </span>
          ?
        </Dialog.Description>

        {hasFolder && (
          <label className="flex w-fit cursor-pointer items-center gap-2 select-none">
            <Checkbox.Root
              checked={recursive}
              onCheckedChange={setRecursive}
              className={cn(
                "flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-[2px] border border-line bg-field text-white hover:bg-field-hover data-[checked]:border-accent data-[checked]:bg-accent data-[checked]:hover:bg-accent",
                FOCUS_RING,
              )}
            >
              <Checkbox.Indicator className="flex items-center justify-center">
                <Checkmark size={12} />
              </Checkbox.Indicator>
            </Checkbox.Root>
            <span className="text-neutral-100">Recursive</span>
          </label>
        )}

        <DialogError message={error} />
      </div>

      <DialogFooter
        submitLabel="Archive"
        disabled={nodes.length === 0}
        pending={pending}
        autoFocusSubmit
      />
    </form>
  );
}

export function ArchiveDialog({
  open,
  session,
  nodes,
  itemLabel,
  onOpenChange,
  onConfirm,
}: {
  open: boolean;
  session: number;
  nodes: readonly TreeNode[];
  itemLabel: string;
  onOpenChange: (open: boolean) => void;
  onConfirm: (recursive: boolean) => Promise<string | null>;
}) {
  const single = nodes.length === 1 ? nodes[0] : null;
  const title = single
    ? isGroup(single)
      ? "Archive folder"
      : `Archive ${itemLabel}`
    : `Archive ${nodes.length} items`;

  return (
    <ModalDialog open={open} onOpenChange={onOpenChange} title={title} size="sm">
      <ArchiveForm
        key={session}
        nodes={nodes}
        onConfirm={onConfirm}
        onClose={() => onOpenChange(false)}
      />
    </ModalDialog>
  );
}
