"use client";

import { useCallback, useState, useSyncExternalStore, useTransition } from "react";
import { ModalDialog, useIsOpenRef } from "@/components/ui/dialog";
import { BUTTON } from "@/components/ui/styles";
import { showToast } from "@/components/ui/toast";
import { outcomeToasts, sendCommand, type CommandOutcome } from "./commands";
import { formatTelemetry, telemetry } from "./telemetry";

const OUTCOMES: Record<CommandOutcome["outcome"], { readonly text: string; readonly className: string }> = {
  succeeded: { text: "Confirmed", className: "text-connected" },
  failed: { text: "Failed", className: "text-danger" },
  unknown: { text: "Unknown, it may have been executed", className: "text-connecting" },
  rejected: { text: "Not sent", className: "text-danger" },
};

/** Sends an on/off command. Shows how the request ended apart from the state that is measured. */
export function CommandDialog({
  isOpen,
  onOpenChange,
  commandKey,
  stateKey,
}: {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  commandKey: string;
  /** The channel that measures what the command changes, if there is one. */
  stateKey?: string;
}) {
  const [last, setLast] = useState<(CommandOutcome & { readonly value: boolean }) | null>(null);
  const [isPending, startSending] = useTransition();
  const isOpenRef = useIsOpenRef(isOpen);

  const send = (value: boolean) => {
    setLast(null);
    startSending(async () => {
      const result = await sendCommand(commandKey, value);
      if (isOpenRef.current) return setLast({ ...result, value });
      const { success, problem } = outcomeToasts(commandKey, value, result);
      if (success) showToast(success);
      if (problem) showToast(problem);
    });
  };

  return (
    <ModalDialog open={isOpen} onOpenChange={onOpenChange} title={<span className="font-mono">{commandKey}</span>} size="sm">
      <div className="flex flex-col gap-3 px-2 pt-2">
        <div className="grid grid-cols-2 gap-2">
          {[false, true].map((value) => (
            <button key={String(value)} type="button" disabled={isPending} onClick={() => send(value)} className={BUTTON}>
              Send {formatTelemetry(value)}
            </button>
          ))}
        </div>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
          <dt className="text-neutral-400">Request</dt>
          <dd role="status" className="break-words">
            {isPending && "Waiting for an answer…"}
            {!isPending && !last && "--"}
            {!isPending && last && (
              <>
                {formatTelemetry(last.value)}: <span className={OUTCOMES[last.outcome].className}>{OUTCOMES[last.outcome].text}</span>
                {last.devices > 1 && `, by ${last.confirmed} of ${last.devices} devices`}
                {last.error && <span className="block text-neutral-400">{last.error}</span>}
              </>
            )}
          </dd>
          {stateKey && (
            <>
              <dt className="font-mono text-neutral-400">{stateKey}</dt>
              <dd className="font-mono">
                <LiveValue channel={stateKey} />
              </dd>
            </>
          )}
        </dl>
      </div>
    </ModalDialog>
  );
}

function LiveValue({ channel }: { channel: string }) {
  const subscribe = useCallback((listener: () => void) => telemetry.subscribe(channel, listener), [channel]);
  return formatTelemetry(useSyncExternalStore(subscribe, () => telemetry.latest(channel), () => undefined));
}
