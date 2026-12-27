import { useDeferredValue, useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { rowAfterKey } from "@/components/tree/tree";
import { formatTelemetry, telemetry } from "@/features/channels/telemetry";
import { channelUnits } from "@/features/channels/units";
import { toggled } from "@/lib/values";
import { isTap, type ConnectionEnd } from "../model/connection";
import { nameOf, type SchematicDocument, type SchematicItem } from "../model/document";
import { boundsOf, type Rect } from "../model/geometry";
import { useEditorState } from "../use-editor-state";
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
export function CanvasContents({ view }: { view: CanvasView }) {
  const isEditing = useEditorState(view.editor, (state) => state.isEditing);
  // Deferred, because the canvas should not wait for this.
  const document = useDeferredValue(useEditorState(view.editor, (state) => state.document));
  return isEditing ? <Items view={view} document={document} /> : <Controls view={view} document={document} />;
}

export const titleOf = (item: SchematicItem) => item.label || nameOf(item);

/** Everything that can be pressed while viewing, such as switches and valves, and the values of the channels. */
function Controls({ view, document }: { view: CanvasView; document: SchematicDocument }) {
  const { editor } = view;
  useReadingsInterval();
  const entries = document.widgets.flatMap((widget): Entry[] => {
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
  return (
    <>
      <EntryList label="Controls" entries={entries} view={view} />
      <Readings widgets={document.widgets} />
    </>
  );
}

/** Renders regularly. What controls and values show comes from telemetry, which changes too often to render every time. */
export function useReadingsInterval() {
  const [, update] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => update((count) => count + 1), READINGS_INTERVAL_MS);
    return () => clearInterval(timer);
  }, []);
}

/** The latest value of every channel that these widgets show. */
export function Readings({ widgets }: { widgets: readonly Widget[] }) {
  const readings = widgets.flatMap((widget) => sourcesOf(widget).map((source, index) => ({ widget, source, index }))).slice(0, MAX_LISTED);
  if (readings.length === 0) return null;
  return (
    <ul aria-label="Values">
      {readings.map(({ widget, source, index }) => (
        <li key={`${widget.id} ${index}`}>
          {[widget.label, (widget.kind === "chart" && widget.curves.length > 1) || !widget.label ? source.name || source.channel : ""]
            .filter(Boolean)
            .join(", ")}
          : {widget.kind === "channel" ? channelReading(widget) : formatTelemetry(telemetry.latest(source.channel))} {channelUnits.get(source.channel)}
          {isStale(source) && " (stale)"}
        </li>
      ))}
    </ul>
  );
}

/** Everything that can be selected while editing. After selecting, the canvas has the focus, so that the arrow keys move the selection. */
function Items({ view, document }: { view: CanvasView; document: SchematicDocument }) {
  const { editor } = view;
  const selectedIds = useDeferredValue(useEditorState(editor, (state) => state.selectedIds));
  const items = useMemo(() => {
    const names = new Map(document.widgets.map((widget) => [widget.id, titleOf(widget)]));
    const endName = (end: ConnectionEnd) => (isTap(end) ? "another connection" : names.get(end.widgetId));
    return [
      ...document.widgets.map((widget) => ({ id: widget.id, label: widget.label ? `${widget.label}, ${nameOf(widget)}` : nameOf(widget) })),
      ...document.connections.map(({ id, label, from, to }) => ({ id, label: `${label || "Connection"} from ${endName(from)} to ${endName(to)}` })),
    ].slice(0, MAX_LISTED);
  }, [document]);

  const entries = items.map(({ id, label }): Entry => ({
    id,
    label,
    isPressed: selectedIds.has(id),
    rectOf: () => editor.layout.placed.get(id)?.rect ?? boundsOf(editor.layout.routes.get(id) ?? []),
    press: (isAdding) => {
      editor.select(isAdding ? toggled(editor.getState().selectedIds, id) : new Set([id]), { openProperties: true });
      if (!isAdding) view.focusCanvas();
    },
  }));
  return <EntryList label="Items" entries={entries} view={view} />;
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

/** Buttons that are one tab stop together. The up and down arrows move between them. */
function EntryList({ label, entries, view }: { label: string; entries: readonly Entry[]; view: CanvasView }) {
  const [focusedId, setFocusedId] = useState<string>();
  const tabStopId = entries.some(({ id }) => id === focusedId) ? focusedId : entries[0]?.id;
  if (entries.length === 0) return null;

  const handleKey = (e: KeyboardEvent<HTMLElement>) => {
    const next = rowAfterKey(entries, tabStopId, e.key);
    if (!next) return;
    e.preventDefault();
    e.currentTarget.querySelector<HTMLElement>(`[data-entry="${CSS.escape(next.id)}"]`)?.focus();
  };
  return (
    <div role="toolbar" aria-orientation="vertical" aria-label={label} onKeyDown={handleKey} onBlur={() => view.showFocus(null)}>
      {entries.map(({ id, label, isPressed, rectOf, press }) => (
        <button
          key={id}
          type="button"
          data-entry={id}
          tabIndex={id === tabStopId ? 0 : -1}
          aria-pressed={isPressed}
          onFocus={() => {
            setFocusedId(id);
            view.showFocus(rectOf);
          }}
          onClick={(e) => press(e.shiftKey || e.ctrlKey || e.metaKey)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
