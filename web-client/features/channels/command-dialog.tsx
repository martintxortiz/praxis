import { createMemo, createSignal, createUniqueId, onCleanup, Show, untrack } from "solid-js";
import { DialogFooter, ModalDialog, type DialogProps } from "@/components/ui/dialog";
import { FieldRow, type Option } from "@/components/ui/form-controls";
import type { Message } from "@/components/ui/message";
import { OverflowText } from "@/components/ui/overflow-text";
import { SelectControl } from "@/components/ui/select-control";
import { DIALOG_FIELD, DIALOG_INPUT } from "@/components/ui/styles";
import { showToast } from "@/components/ui/toast";
import type { DataType } from "@/features/nodes/node";
import { timeline } from "@/features/timeline/timeline";
import { cn } from "@/lib/cn";
import { follow } from "@/lib/follow";
import { MAX_TEXT_LENGTH } from "@/lib/rules";
import { describeOutcome, formatCommandValue, outcomeToasts, parseCommandValue, REPLAY_WARNING, sendCommand } from "./commands";
import { shown } from "./shown";
import { formatTelemetry, telemetry } from "./telemetry";

export function CommandDialog(
  props: DialogProps & {
    commandKey: string;
    dataType: DataType;
    stateKey?: string;
    devices: readonly Option<string>[];
    workspaceId?: string;
    initialValue?: boolean;
    send?: typeof sendCommand;
  },
) {
  const id = createUniqueId();
  const [text, setText] = createSignal(untrack(() => String(props.initialValue ?? "")));
  const isLive = follow(timeline.subscribe, () => timeline.isLive);
  // Pin the choices for this dialog. A newly connected device must never join a pending send.
  const devices = untrack(() => props.devices);
  const options = devices.length > 1 ? [...devices, { value: "all", label: `All ${devices.length} devices` }] : devices;
  const [recipient, setRecipient] = createSignal(devices.length === 1 ? devices[0].value : undefined);
  const [message, setMessage] = createSignal<Message | null>(null);
  const [isPending, setPending] = createSignal(false);
  const value = () => parseCommandValue(props.dataType, text());

  const submit = async (e: SubmitEvent) => {
    e.preventDefault();
    const sent = value();
    const selected = recipient();
    if (!selected || sent === undefined || isPending() || !timeline.isLive) return;
    setMessage(null);
    setPending(true);
    try {
      const targets = selected === "all" ? devices.map((device) => device.value) : [selected];
      const result = await (props.send ?? sendCommand)(props.commandKey, sent, { devices: targets, workspaceId: props.workspaceId });
      if (props.isOpen) return void setMessage(describeOutcome(props.commandKey, sent, result));
      const { success, problem } = outcomeToasts(props.commandKey, sent, result);
      if (success) showToast(success);
      if (problem) showToast(problem);
    } finally {
      setPending(false);
    }
  };

  return (
    <ModalDialog
      isOpen={props.isOpen}
      onClose={props.onClose}
      title={
        <>
          Send <span class="font-bold">{props.commandKey}</span>
        </>
      }
      size="sm"
    >
      <form onSubmit={(e) => void submit(e)}>
        <div class="flex flex-col gap-2 pt-2">
          <FieldRow label="Device" id={`${id}-device`} isRequired>
            <SelectControl
              id={`${id}-device`}
              label="Device"
              options={options}
              value={recipient()}
              placeholder={devices.length ? "Choose a device" : "No active device"}
              disabled={devices.length < 2 || isPending()}
              surface={DIALOG_FIELD}
              onChange={setRecipient}
            />
          </FieldRow>
          <FieldRow label="Value" id={id} isRequired>
            <ValueControl id={id} dataType={props.dataType} text={text()} isInvalid={text() !== "" && value() === undefined} onChange={setText} />
          </FieldRow>
          <Show when={props.stateKey}>
            {(stateKey) => (
              <FieldRow label="State">
                <div class="flex h-7 min-w-0 items-center justify-between gap-2 px-2 font-mono">
                  <OverflowText class="text-neutral-300">{stateKey()}</OverflowText>
                  {/* The key gives way first, so a short value such as FALSE is never cut off. */}
                  <span class="flex max-w-1/2 shrink-0">
                    <LiveValue channel={stateKey()} source={telemetry} />
                  </span>
                </div>
              </FieldRow>
            )}
          </Show>
        </div>
        <DialogFooter
          submitLabel="Send"
          closeLabel="Close"
          onClose={props.onClose}
          message={isLive() ? message() : { type: "warning", text: REPLAY_WARNING }}
          disabled={!isLive() || !recipient() || value() === undefined}
          pending={isPending()}
        />
      </form>
    </ModalDialog>
  );
}

const SWITCH_OPTIONS = [true, false].map((value) => ({ value: String(value), label: formatCommandValue(value) }));

const TYPED: Record<Exclude<DataType, "bool">, { readonly placeholder: string; readonly inputmode: "decimal" | "text" }> = {
  float: { placeholder: "Number", inputmode: "decimal" },
  int: { placeholder: "Whole number", inputmode: "text" },
  str: { placeholder: "Text", inputmode: "text" },
};

const ValueControl = (props: { id: string; dataType: DataType; text: string; isInvalid: boolean; onChange: (text: string) => void }) => (
  <Show
    when={props.dataType !== "bool" && TYPED[props.dataType]}
    fallback={
      <SelectControl
        id={props.id}
        label="Value"
        options={SWITCH_OPTIONS}
        value={props.text || undefined}
        placeholder="Choose a value"
        autoFocus
        surface={DIALOG_FIELD}
        onChange={props.onChange}
      />
    }
  >
    {(typed) => (
      <input
        id={props.id}
        type="text"
        required
        maxlength={MAX_TEXT_LENGTH}
        data-autofocus=""
        autocomplete="off"
        spellcheck="false"
        placeholder={typed().placeholder}
        inputmode={typed().inputmode}
        value={props.text}
        aria-invalid={props.isInvalid ? "true" : undefined}
        onInput={(e) => props.onChange(e.currentTarget.value)}
        class={cn(DIALOG_INPUT, "font-mono placeholder:font-sans aria-invalid:text-danger")}
      />
    )}
  </Show>
);

// A command changes what happens now, so its dialog shows live values, also when the page shows the past.
export function LiveValue(props: { channel: string; staleClass?: string; source?: Pick<typeof telemetry, "latest" | "isStale" | "isLoading" | "subscribe"> }) {
  const channel = untrack(() => props.channel);
  const source = untrack(() => props.source ?? shown);
  const [tick, setTick] = createSignal(0);
  onCleanup(source.subscribe(channel, () => setTick((count) => count + 1)));
  const text = createMemo(() => {
    tick();
    return formatTelemetry(source.latest(channel));
  });
  const isStale = createMemo(() => {
    tick();
    return source.isStale(channel) && !source.isLoading(channel);
  });
  return (
    <span class={cn("min-w-0", isStale() && (props.staleClass ?? "outline-2 outline-offset-3 outline-danger outline-dotted"))}>
      <OverflowText>{text()}</OverflowText>
      <Show when={isStale()}>
        <span class="sr-only"> (stale)</span>
      </Show>
    </span>
  );
}
