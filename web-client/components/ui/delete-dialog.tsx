import type { JSX } from "@solidjs/web";
import { createSignal } from "solid-js";
import type { Result } from "@/lib/result";
import { DialogFooter, ModalDialog, type DialogProps } from "./dialog";

export function DeleteDialog(
  props: DialogProps & { title: string; disabled?: boolean; children: JSX.Element; onConfirm: () => Promise<Result<unknown>> },
) {
  const [error, setError] = createSignal<string | null>(null);
  const [isPending, setPending] = createSignal(false);
  const close = () => {
    if (!isPending()) props.onClose();
  };
  const submit = async (e: SubmitEvent) => {
    e.preventDefault();
    if (isPending() || props.disabled) return;
    setError(null);
    setPending(true);
    try {
      const result = await props.onConfirm();
      if (result.ok) props.onClose();
      else setError(result.error);
    } finally {
      setPending(false);
    }
  };

  return (
    <ModalDialog isOpen={props.isOpen} onClose={close} title={props.title} size="sm">
      <form onSubmit={(e) => void submit(e)}>
        <div class="flex flex-col gap-3 px-2 pt-2 leading-5 text-neutral-300">{props.children}</div>
        <DialogFooter submitLabel="Delete" onClose={close} message={error()} pending={isPending()} disabled={props.disabled} />
      </form>
    </ModalDialog>
  );
}
