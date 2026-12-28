import { createSignal, createUniqueId, Show, untrack } from "solid-js";
import { DialogFooter, ModalDialog, type DialogProps } from "@/components/ui/dialog";
import { FieldRow } from "@/components/ui/form-controls";
import type { Message } from "@/components/ui/message";
import { OverflowText } from "@/components/ui/overflow-text";
import { SelectControl } from "@/components/ui/select-control";
import { DIALOG_FIELD, INPUT } from "@/components/ui/styles";
import { showToast } from "@/components/ui/toast";
import type { DataType } from "@/features/nodes/node";
import { cn } from "@/lib/cn";
import { follow } from "@/lib/follow";
import { MAX_TEXT_LENGTH } from "@/lib/rules";
import { describeOutcome, formatCommandValue, outcomeToasts, parseCommandValue, sendCommand } from "./commands";
import { formatTelemetry, telemetry } from "./telemetry";

/** Sends a value with a command. Shows how the request ended apart from the state that is measured. */
export function CommandDialog(
  props: DialogProps & {
    commandKey: string;
    /** What the command takes. */
    dataType: DataType;
    /** The channel that measures what the command changes, if there is one. */
    stateKey?: string;
    /** Only replaced on the test page. */
    send?: typeof sendCommand;
  },
) {
  const id = createUniqueId();
  // Nothing is chosen at first, so that nobody sends a value they did not pick.
  const [text, setText] = createSignal("");
  const [message, setMessage] = createSignal<Message | null>(null);
  const [isPending, setPending] = createSignal(false);
  const value = () => parseCommandValue(props.dataType, text());

  const submit = async (e: SubmitEvent) => {
    e.preventDefault();
    const sent = value();
    if (sent === undefined || isPending()) return;
    setMessage(null);
    setPending(true);
    const result = await (props.send ?? sendCommand)(props.commandKey, sent);
    setPending(false);
    if (props.isOpen) return void setMessage(describeOutcome(props.commandKey, sent, result));
    const { success, problem } = outcomeToasts(props.commandKey, sent, result);
    if (success) showToast(success);
    if (problem) showToast(problem);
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
          <FieldRow label="Value" id={id} isRequired>
            <ValueControl id={id} dataType={props.dataType} text={text()} onChange={setText} />
          </FieldRow>
          <Show when={props.stateKey}>
            {(stateKey) => (
              <FieldRow label="State">
                <div class="flex h-7 min-w-0 items-center justify-between gap-2 px-2 font-mono">
                  <OverflowText class="text-neutral-300">{stateKey()}</OverflowText>
                  <LiveValue channel={props.stateKey ?? ""} />
                </div>
              </FieldRow>
            )}
          </Show>
        </div>
        {/* Not "Cancel", because closing the dialog does not stop a command that was sent. */}
        <DialogFooter
          submitLabel="Send"
          closeLabel="Close"
          onClose={props.onClose}
          message={message()}
          disabled={value() === undefined}
          pending={isPending()}
        />
      </form>
    </ModalDialog>
  );
}

const SWITCH_OPTIONS = [true, false].map((value) => ({ value: String(value), label: formatCommandValue(value) }));

const TYPED: Record<Exclude<DataType, "bool">, { readonly placeholder: string; readonly inputmode: "decimal" | "text" }> = {
  float: { placeholder: "Number", inputmode: "decimal" },
  int: { placeholder: "Whole number", inputmode: "text" }, // Number keyboards of phones may have no minus.
  str: { placeholder: "Text", inputmode: "text" },
};

/** Chooses or types a value of any type. `parseCommandValue` turns the text into the value. */
const ValueControl = (props: { id: string; dataType: DataType; text: string; onChange: (text: string) => void }) => (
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
        aria-invalid={props.text !== "" && parseCommandValue(props.dataType, props.text) === undefined ? "true" : undefined}
        onInput={(e) => props.onChange(e.currentTarget.value)}
        class={cn(DIALOG_FIELD, INPUT, "h-7 font-mono placeholder:font-sans aria-invalid:text-danger")}
      />
    )}
  </Show>
);

/** Needs a channel that never changes. */
function LiveValue(props: { channel: string }) {
  const channel = untrack(() => props.channel);
  const text = follow(
    (listener) => telemetry.subscribe(channel, listener),
    () => formatTelemetry(telemetry.latest(channel)),
  );
  const isStale = follow(
    (listener) => telemetry.subscribe(channel, listener),
    () => telemetry.isStale(channel),
  );
  return (
    <span class={cn("min-w-0", isStale() && "outline-2 outline-offset-3 outline-danger outline-dotted")}>
      <OverflowText>{text()}</OverflowText>
      <Show when={isStale()}>
        <span class="sr-only"> (stale)</span>
      </Show>
    </span>
  );
}
