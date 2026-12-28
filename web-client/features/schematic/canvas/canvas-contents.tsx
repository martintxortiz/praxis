import { createMemo, createSignal, For, onSettled, Show, untrack, type Accessor } from "solid-js";
import { rowAfterKey } from "@/components/tree/tree";
import { formatTelemetry, telemetry } from "@/features/channels/telemetry";
import { channelUnits } from "@/features/channels/units";
import { toggled } from "@/lib/values";
import { editorState } from "../editor-state";
import { isTap, type ConnectionEnd } from "../model/connection";
import { nameOf, type SchematicItem } from "../model/document";
import { boundsOf, type Rect } from "../model/geometry";
import type { CanvasView } from "./canvas-view";
import { channelReading } from "../widgets/channel";
import type { Widget } from "../widgets/registry";
import { isStale, sourcesOf } from "../widgets/source";
import { controlsOf } from "./pick";

// ponytail: only the first items, because more are not useful one by one and slow down the page. Limit it to what is on screen if that is not enough.
const MAX_LISTED = 500;
const READINGS_INTERVAL_MS = 2000;

/**
 * What is on the canvas, for the keyboard and for screen readers. It goes inside the <canvas>, where browsers do not show it
 * but can focus it. The canvas draws an outline around what has the focus.
 */
export function CanvasContents(props: { view: CanvasView }) {
  const isEditing = editorState(
    untrack(() => props.view.editor),
    (state) => state.isEditing,
  );
  return (
    <Show when={isEditing()} fallback={<Controls view={props.view} />}>
      <Items view={props.view} />
    </Show>
  );
}

export const titleOf = (item: SchematicItem) => item.label || nameOf(item);

/** Everything that can be pressed while viewing, such as switches and valves, and the values of the channels. */
function Controls(props: { view: CanvasView }) {
  const view = untrack(() => props.view);
  const { editor } = view;
  const document = editorState(editor, (state) => state.document);
  const tick = createReadingsTick();
  const entries = createMemo(() => {
    tick();
    return document().widgets.flatMap((widget): Entry[] => {
      const found = editor.layout.placed.get(widget.id);
      if (!found) return [];
      return controlsOf(found).map(({ label, isOn }, index) => {
        /** As it is when it is used, because a button can send something else after its state changed. */
        const current = () => {
          const placed = editor.layout.placed.get(widget.id);
          return placed && controlsOf(placed)[index];
        };
        return {
          id: `${widget.id} ${index}`,
          label: `${titleOf(widget)}: ${label}`,
          isPressed: isOn,
          rectOf: () => current()?.rect ?? null,
          press: () => {
            const control = current();
            if (control) view.pressControl(widget.id, control);
          },
        };
      });
    });
  });
  return (
    <>
      <EntryList label="Controls" entries={entries()} view={view} />
      <Readings widgets={document().widgets} />
    </>
  );
}

/** Changes regularly. What controls and values show comes from telemetry, which changes too often to follow every time. */
export function createReadingsTick(): Accessor<number> {
  const [tick, setTick] = createSignal(0);
  onSettled(() => {
    const timer = setInterval(() => setTick((count) => count + 1), READINGS_INTERVAL_MS);
    return () => clearInterval(timer);
  });
  return tick;
}

/** The latest value of every channel that these widgets show. */
export function Readings(props: { widgets: readonly Widget[] }) {
  const tick = createReadingsTick();
  const readings = createMemo(() => {
    tick();
    return props.widgets
      .flatMap((widget) =>
        sourcesOf(widget).map((source) => {
          const isUnclear = (widget.kind === "chart" && widget.curves.length > 1) || !widget.label;
          const name = [widget.label, isUnclear ? source.name || source.channel : ""].filter(Boolean).join(", ");
          const value = widget.kind === "channel" ? channelReading(widget) : formatTelemetry(telemetry.latest(source.channel));
          return `${name}: ${value} ${channelUnits.get(source.channel)}${isStale(source) ? " (stale)" : ""}`;
        }),
      )
      .slice(0, MAX_LISTED);
  });
  return (
    <Show when={readings().length > 0}>
      <ul aria-label="Values">
        <For each={readings()} keyed={false}>
          {(reading) => <li>{reading()}</li>}
        </For>
      </ul>
    </Show>
  );
}

/** Everything that can be selected while editing. After selecting, the canvas has the focus, so that the arrow keys move the selection. */
function Items(props: { view: CanvasView }) {
  const view = untrack(() => props.view);
  const { editor } = view;
  const document = editorState(editor, (state) => state.document);
  const selectedIds = editorState(editor, (state) => state.selectedIds);
  const items = createMemo(() => {
    const { widgets, connections } = document();
    const names = new Map(widgets.map((widget) => [widget.id, titleOf(widget)]));
    const endName = (end: ConnectionEnd) => (isTap(end) ? "another connection" : names.get(end.widgetId));
    return [
      ...widgets.map((widget) => ({ id: widget.id, label: widget.label ? `${widget.label}, ${nameOf(widget)}` : nameOf(widget) })),
      ...connections.map(({ id, label, from, to }) => ({ id, label: `${label || "Connection"} from ${endName(from)} to ${endName(to)}` })),
    ].slice(0, MAX_LISTED);
  });
  const entries = createMemo(() =>
    items().map(({ id, label }): Entry => ({
      id,
      label,
      isPressed: selectedIds().has(id),
      rectOf: () => editor.layout.placed.get(id)?.rect ?? boundsOf(editor.layout.routes.get(id) ?? []),
      press: (isAdding) => {
        editor.select(isAdding ? toggled(editor.getState().selectedIds, id) : new Set([id]), { openProperties: true });
        if (!isAdding) view.focusCanvas();
      },
    })),
  );
  return <EntryList label="Items" entries={entries()} view={view} />;
}

interface Entry {
  readonly id: string;
  readonly label: string;
  /** Undefined when it is not known. */
  readonly isPressed: boolean | undefined;
  /** Where it is on the canvas now. */
  readonly rectOf: () => Rect | null;
  readonly press: (isAdding: boolean) => void;
}

/** For a button that is on, off, or not known. */
export const ariaPressed = (isPressed: boolean | undefined) => (isPressed === undefined ? undefined : isPressed ? "true" : "false");

/** Buttons that are one tab stop together. The up and down arrows move between them. */
function EntryList(props: { label: string; entries: readonly Entry[]; view: CanvasView }) {
  const [focusedId, setFocusedId] = createSignal<string>();
  const tabStopId = createMemo(() => (props.entries.some(({ id }) => id === focusedId()) ? focusedId() : props.entries[0]?.id));

  const handleKey = (e: KeyboardEvent & { readonly currentTarget: HTMLElement }) => {
    const next = rowAfterKey(props.entries, tabStopId(), e.key);
    if (!next) return;
    e.preventDefault();
    e.currentTarget.querySelector<HTMLElement>(`[data-entry="${CSS.escape(next.id)}"]`)?.focus();
  };
  return (
    <Show when={props.entries.length > 0}>
      <div role="toolbar" aria-orientation="vertical" aria-label={props.label} onKeyDown={handleKey} onFocusOut={() => props.view.showFocus(null)}>
        <For each={props.entries} keyed={(entry) => entry.id}>
          {(entry) => (
            <button
              type="button"
              data-entry={entry().id}
              tabindex={entry().id === tabStopId() ? 0 : -1}
              aria-pressed={ariaPressed(entry().isPressed)}
              onFocus={() => {
                setFocusedId(entry().id);
                props.view.showFocus(entry().rectOf);
              }}
              onClick={(e) => entry().press(e.shiftKey || e.ctrlKey || e.metaKey)}
            >
              {entry().label}
            </button>
          )}
        </For>
      </div>
    </Show>
  );
}
