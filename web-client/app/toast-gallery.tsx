import type { JSX } from "@solidjs/web";
import { createSignal, For, onCleanup, Show } from "solid-js";
import type { TreeNode } from "@/components/tree/tree";
import { COPY_BLOCKED } from "@/components/tree/tree-view";
import { createDialog } from "@/components/ui/dialog";
import { LoadError } from "@/components/ui/load-error";
import { Loading } from "@/components/ui/loading";
import { BUTTON } from "@/components/ui/styles";
import { closeToast, showToast } from "@/components/ui/toast";
import { CommandDialog } from "@/features/channels/command-dialog";
import type { CommandOutcome, sendCommand } from "@/features/channels/commands";
import { channelHistory } from "@/features/channels/history";
import { telemetry } from "@/features/channels/telemetry";
import { ArchiveDialog } from "@/features/nodes/archive-dialog";
import { notRestoredToast } from "@/features/nodes/archive-page";
import type { DataType } from "@/features/nodes/node";
import { notGroupedToast, notSavedToast, updatedToast } from "@/features/nodes/node-dialog";
import { notMovedToast } from "@/features/nodes/node-tree";
import { encodeBlueprint } from "@/features/schematic/editing/blueprint";
import { NOTHING_TO_PASTE, SchematicEditor } from "@/features/schematic/editing/editor";
import { importToast } from "@/features/schematic/panels/assets-panel";
import { SYMBOL_NOT_REMOVED, SYMBOLS_NOT_STORED } from "@/features/schematic/panels/symbol-dialog";
import { sendFromSchematic } from "@/features/schematic/send-command";
import type { Source } from "@/features/storage/data";
import { DeleteDataDialog } from "@/features/storage/data-page";
import { CONNECTION_LOST, failure, success } from "@/lib/result";
import { follow } from "@/lib/follow";
import { DATA_TYPES } from "@/lib/rules";

/**
 * Runs the real code of the app with made-up answers, so that what shows here is what the user gets.
 * Nothing is sent to a device, and nothing is saved.
 */

type Buttons = Readonly<Record<string, () => unknown>>;

const COMMAND = "test_cmd";
/** Long enough to see the waiting state, and to close a dialog before the answer. */
const ANSWER_MS = 2500;
const NO_API = "Couldn’t reach the Praxis API.";

const answer = async <T,>(value: T): Promise<T> => {
  await new Promise((resolve) => setTimeout(resolve, ANSWER_MS));
  return value;
};

// Commands

const outcome = (
  outcome: CommandOutcome["outcome"],
  devices: number,
  problems: Readonly<Record<string, string>> = {},
  error = "",
): CommandOutcome => ({
  outcome,
  devices,
  confirmed: devices - Object.keys(problems).length,
  problems: Object.entries(problems).map(([device, text]) => ({ device, text })),
  error,
});
const LONG = "the valve is stuck, and the pressure behind it is too high to open it by hand";
const OUTCOMES: Readonly<Record<string, CommandOutcome>> = {
  Confirmed: outcome("succeeded", 1),
  "Confirmed by all 3": outcome("succeeded", 3),
  "Partly failed": outcome("failed", 3, { "Pump B": "not connected" }),
  Failed: outcome("failed", 1, { "Pump A": "the valve is stuck" }),
  "All 6 failed (long)": outcome("failed", 6, Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`Pump ${n}`, LONG]))),
  "Different reasons": outcome("failed", 5, {
    "Pump A": "not connected",
    "Pump B": "not connected",
    "Pump C": "the valve is stuck",
    "Pump D": "did not answer in time",
  }),
  "Partly no answer": outcome("unknown", 3, { "Pump B": "did not answer in time" }),
  "No answer": outcome("unknown", 1, { "Pump A": "did not answer in time" }),
  "Server unreachable": outcome("unknown", 0, {}, CONNECTION_LOST.error),
  "Not sent": outcome("rejected", 0, {}, "Pump A: not connected."),
};
const sendAnd =
  (outcome: CommandOutcome): typeof sendCommand =>
  () =>
    answer(outcome);
const eachOutcome = (run: (outcome: CommandOutcome) => unknown): Buttons =>
  Object.fromEntries(Object.entries(OUTCOMES).map(([name, outcome]) => [name, () => run(outcome)]));

const SCHEMATIC_COMMANDS: Buttons = {
  ...eachOutcome((outcome) => sendFromSchematic({ command: COMMAND, value: true }, sendAnd(outcome))),
  "No command chosen": () => sendFromSchematic({ command: "", value: true }),
  "State unknown": () => sendFromSchematic({ command: COMMAND, value: null }),
};

// Connection

/** Nothing listens here, so connecting fails like it does when the API is down. */
const DEAD_URL = "ws://127.0.0.1:1";
let realUrl = "";

function dropConnection() {
  if (telemetry.url === DEAD_URL) return;
  realUrl = telemetry.url;
  telemetry.setUrl(DEAD_URL);
}
function restoreConnection() {
  if (telemetry.url === DEAD_URL) telemetry.setUrl(realUrl);
}
/** The name is not a valid channel, so the API refuses the request. */
const failHistory = () => channelHistory.subscribe("not a channel", 1000, () => {})();

// Trees

const TREE_TOASTS: Buttons = {
  "Workspace updated": () => showToast(updatedToast("Workspaces", "SCHEMATIC", "Tank Farm")),
  "Channel updated": () => showToast(updatedToast("Channels", "DATA", "p_lox")),
  "Command updated": () => showToast(updatedToast("Channels", "COMMAND", COMMAND)),
  "Device updated": () => showToast(updatedToast("Devices", "DEVICE", "Pump A")),
  "Group updated": () => showToast(updatedToast("Channels", "GROUP", "Pumps")),
  "Create failed": () => showToast(notSavedToast("create", "Pump", CONNECTION_LOST.error)),
  "Save failed": () => showToast(notSavedToast("save", "Pump", NO_API)),
  "Partly grouped": () => showToast(notGroupedToast("Pumps", NO_API)),
  "Move failed": () => showToast(notMovedToast("Pump", CONNECTION_LOST.error)),
  "Move of several failed": () => showToast(notMovedToast("all 3 items", NO_API)),
  "Restore failed": () => showToast(notRestoredToast("Pump", NO_API)),
  "Copy blocked": () => showToast(COPY_BLOCKED),
};
const ARCHIVED: TreeNode = { id: "test", name: "Pump", parentId: "", isGroup: false, children: [] };

// Schematics, each with an editor of its own that is not shown

const CENTER = { x: 0, y: 0 };
const box = (id: string, x: number, y = 0) => ({ kind: "asset", asset: "box", id, x, y, width: 100, height: 60 });
const UNREADABLE = { kind: "?" };

function openEditor(content: Record<string, unknown> = { components: [box("a", 0)] }, save = async () => success("2")) {
  const editor = new SchematicEditor({ content, updatedAt: "1" }, save, showToast);
  editor.setEditing(true);
  return editor;
}

function failSave() {
  let attempts = 0;
  const editor = openEditor(undefined, async () => (attempts++ === 0 ? failure(NO_API) : success("2")));
  editor.edit({ label: "Changed" }, new Set(["a"]));
  editor.flush();
}

function deleteBranchedLine() {
  const editor = openEditor({
    components: [box("a", 0), box("b", 400), box("c", 200, 300)],
    connections: [
      { id: "main", from: { widgetId: "a", side: "right" }, to: { widgetId: "b", side: "left" } },
      { id: "branch", from: { kind: "tap", connectionId: "main", t: 0.5 }, to: { widgetId: "c", side: "top" } },
    ],
  });
  editor.select(new Set(["main"]));
  editor.deleteSelected();
}

function copyWithoutClipboard() {
  const editor = openEditor();
  editor.selectAll();
  Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
  editor.copySelected();
  Reflect.deleteProperty(navigator, "clipboard"); // Brings back the real one, which is inherited.
}

const SCHEMATIC_TOASTS: Buttons = {
  "Save failed, retry works": failSave,
  "Unreadable items": () => openEditor({ components: [box("a", 0), UNREADABLE, UNREADABLE] }),
  "Changed elsewhere": () => openEditor().receive({ content: { components: [box("b", 0)] }, updatedAt: "2" }),
  "Delete a branched line": deleteBranchedLine,
  "Copy blocked": copyWithoutClipboard,
  "Paste blocked": () => openEditor().pasteText(null, CENTER),
  "Paste damaged parts": () => openEditor().pasteText("praxis0:damaged", CENTER),
  "Paste partly unreadable": async () =>
    openEditor().pasteText(await encodeBlueprint({ components: [box("a", 0), UNREADABLE], connections: [] }), CENTER),
  "Nothing to paste": () => showToast(NOTHING_TO_PASTE),
};

const SYMBOL_TOASTS: Buttons = {
  Imported: () => showToast(importToast({ count: 3, unreadable: [] })),
  "Partly imported": () => showToast(importToast({ count: 3, unreadable: ["pump.svg"] })),
  "Import failed": () => showToast(importToast({ count: 0, unreadable: ["pump.svg"] })),
  "Not stored": () => showToast(SYMBOLS_NOT_STORED),
  "Not removed": () => showToast(SYMBOL_NOT_REMOVED),
};

const RECORDED: Source = {
  ...{ device: "2000000101", name: "Pump A", isConnected: true, isDeleting: false, bytes: 48_000_000 },
  ...{ samples: 1_200_000, events: 14, commands: 3, days: ["25 Dec 2026", "28 Dec 2026"] },
};

type OpenDialog =
  | { readonly kind: "command"; readonly outcome: CommandOutcome; readonly dataType: DataType }
  | { readonly kind: "archive" }
  | { readonly kind: "data"; readonly source: Source | null };

export function Gallery() {
  const state = follow(telemetry.onStateChange, telemetry.state);
  const url = follow(telemetry.onStateChange, () => telemetry.url);
  const [dialog, open] = createDialog<OpenDialog>();
  const [isCrashed, setCrashed] = createSignal(false);
  onCleanup(restoreConnection); // Also when leaving the page.

  return (
    <div class="flex w-full max-w-4xl flex-col gap-6 p-6 text-[13px] text-neutral-200">
      <div class="flex items-start justify-between gap-4">
        <p class="text-neutral-400">
          Everything here runs the real code with made-up answers. Nothing is sent to a device or saved. At most three toasts are visible at once.
        </p>
        <button type="button" onClick={() => closeToast()} class={BUTTON}>
          Close all toasts
        </button>
      </div>

      <Section
        title="Live connection"
        note={`Now ${state()}. Dropping it affects the whole page, including the dot in the header, until you restore it or leave.`}
      >
        <Row buttons={url() === DEAD_URL ? { "Restore connection": restoreConnection } : { "Drop connection": dropConnection }} disabled={!url()} />
        <Row buttons={{ "Recorded values failed": failHistory }} disabled={state() !== "connected"} />
      </Section>

      <Section title="Commands on a schematic" note="Each one waits a moment before it ends.">
        <Row buttons={SCHEMATIC_COMMANDS} />
      </Section>
      <Section title="Commands in the dialog" note="Press Send. Close the dialog before the answer to get it as a toast.">
        <Row buttons={eachOutcome((outcome) => open({ kind: "command", outcome, dataType: "bool" }))} />
        <Row
          buttons={Object.fromEntries(
            DATA_TYPES.map((dataType) => [`Value: ${dataType}`, () => open({ kind: "command", outcome: OUTCOMES.Confirmed, dataType })]),
          )}
        />
      </Section>

      <Section title="Trees" note="Failing to create, save or archive only shows a toast when the dialog was closed before the answer.">
        <Row buttons={{ ...TREE_TOASTS, "Archive failed (dialog)": () => open({ kind: "archive" }) }} />
      </Section>
      <Section title="Schematics" note="Paste and copy replace what you copied from a schematic in this window.">
        <Row buttons={SCHEMATIC_TOASTS} />
      </Section>
      <Section title="Symbols">
        <Row buttons={SYMBOL_TOASTS} />
      </Section>

      <Section title="Recorded data" note="Deleting fails after a moment.">
        <Row
          buttons={{
            "Delete one device": () => open({ kind: "data", source: RECORDED }),
            "Delete everything": () => open({ kind: "data", source: null }),
          }}
        />
      </Section>

      <Section title="Pages that fail" note="The links open in a new tab.">
        <Row buttons={{ "Page crash": () => setCrashed(true) }} />
        <PageLink href="/dashboard/workspace/00000000-0000-0000-0000-000000000000">Workspace that does not exist</PageLink>
        <PageLink href="/dashboard/workspace/nonsense">Invalid workspace address</PageLink>
        <PageLink href="/dashboard/nope">Page that does not exist</PageLink>
      </Section>
      <Section title="Inside panels">
        <Sample label="Tree that could not be loaded">
          <LoadError what="channels" onRetry={() => answer(undefined)} />
        </Sample>
        <Sample label="Loading">
          <Loading label="Loading" />
        </Sample>
      </Section>

      <Show when={isCrashed()}>
        <Crash />
      </Show>
      <Show when={dialog()} keyed>
        {({ content, isOpen, close }) =>
          content.kind === "command" ? (
            <CommandDialog
              isOpen={isOpen()}
              onClose={close}
              commandKey={COMMAND}
              dataType={content.dataType}
              stateKey="test_state"
              send={sendAnd(content.outcome)}
            />
          ) : content.kind === "data" ? (
            <DeleteDataDialog
              isOpen={isOpen()}
              onClose={close}
              source={content.source}
              sources={[RECORDED]}
              onConfirm={() => answer(failure(NO_API))}
            />
          ) : (
            <ArchiveDialog isOpen={isOpen()} onClose={close} itemName="channel" nodes={[ARCHIVED]} onConfirm={() => answer(NO_API)} />
          )
        }
      </Show>
    </div>
  );
}

function Crash(): JSX.Element {
  throw new Error("Crash from the test page");
}

const Section = (props: { title: string; note?: string; children: JSX.Element }) => (
  <section class="flex flex-col gap-2">
    <h2 class="font-medium text-neutral-100">{props.title}</h2>
    <Show when={props.note}>
      <p class="text-neutral-400">{props.note}</p>
    </Show>
    <div class="flex flex-wrap gap-2">{props.children}</div>
  </section>
);

const Row = (props: { buttons: Buttons; disabled?: boolean }) => (
  <For each={Object.entries(props.buttons)}>
    {([name, run]) => (
      <button type="button" disabled={props.disabled} onClick={() => void run()} class={BUTTON}>
        {name}
      </button>
    )}
  </For>
);

const PageLink = (props: { href: string; children: JSX.Element }) => (
  <a href={props.href} target="_blank" class={BUTTON}>
    {props.children}
  </a>
);

const Sample = (props: { label: string; children: JSX.Element }) => (
  <figure class="flex w-64 flex-col gap-1">
    <figcaption class="text-neutral-400">{props.label}</figcaption>
    <div class="flex h-36 flex-col justify-center rounded-[2px] border border-line px-2">{props.children}</div>
  </figure>
);
