import type { ToastOptions } from "../../../components/ui/toast.tsx";
import { telemetry } from "../../channels/telemetry.ts";
import { hangsFrom, reconnected, type Connection, type ConnectionEnd } from "../model/connection.ts";
import {
  cloneDocument,
  copySelection,
  createConnection,
  mapChanged,
  moveWidgets,
  offsetToCenter,
  patchDocument,
  readDocument,
  reorder,
  resetWaypoints,
  reverseConnections,
  saveDocument,
  stackingOptions,
  withChanges,
  type PatchSource,
  type SavedSchematic,
  type SchematicDocument,
  type SchematicItem,
  type StackingMove,
} from "../model/document.ts";
import { boundsOf, unionRects, type Point, type Rect } from "../model/geometry.ts";
import { placeWidgets, type Layout, type PlacedWidget } from "../model/ports.ts";
import { anchorJunctions, moveAnchors, type JunctionAnchors } from "../routing/junctions.ts";
import { applyAnchors, resolveRoutes } from "../routing/routes.ts";
import { CONNECTION_LOST, type Result } from "../../../lib/result.ts";
import { randomId } from "../../../lib/values.ts";
import { TILE_KINDS, rectOf, type Widget } from "../widgets/registry.ts";
import { decodeBlueprint, encodeBlueprint, isBlueprint, writeClipboard } from "./blueprint.ts";
import { createHistory, record, redo, undo, type History } from "./history.ts";
import { removeItems } from "./remove.ts";
import { Saver } from "./saver.ts";

/** The types of workspace that use this editor. */
export type EditedType = "schematic" | "grid";

/** Everything the panels and the canvas show. Replaced as a whole on every change, never modified. */
export interface EditorState {
  readonly document: SchematicDocument;
  /** Ids of the selected widgets and connections. */
  readonly selectedIds: ReadonlySet<string>;
  /** Selected widgets are shown in front, until the user changes the stacking order. */
  readonly raisesSelection: boolean;
  readonly isEditing: boolean;
  readonly isPropertiesOpen: boolean;
  readonly saveError: string | null;
}

interface CommitOptions {
  /** Keeps junctions where these anchors say. */
  readonly anchors?: JunctionAnchors;
  /** Changes of the same group in quick succession are undone together. */
  readonly group?: string;
  readonly saveDelay?: number;
}

/** Content as stored on the server, and the ISO time it was stored. */
interface StoredVersion {
  readonly content: Readonly<Record<string, unknown>>;
  readonly updatedAt: string;
}

/** Tells the server which version a save is based on, so that it never replaces the work of someone else. */
export interface SaveVersion {
  /** Identifies this editor, whose own saves are never a conflict. */
  readonly editor: string;
  /** The `saveId` in the content that this editor shows. Every save writes another one. */
  readonly openedSaveId: unknown;
}

const NOTHING: ReadonlySet<string> = new Set();
/** Waits for a pause in typing or nudging before saving. */
const SAVE_DELAY_MS = 250;
const PASTE_STEP = 20;

export const NOTHING_TO_PASTE: ToastOptions = { type: "info", text: "There are no copied parts to paste." };

export type ConfirmPaste = (paste: () => Promise<void>) => void;

/** Shared by all schematics and grids, so that parts can be copied from one to another. `text` is the same on the system clipboard. */
let clipboard: { readonly copied: SchematicDocument; pasteCount: number; text?: string } | null = null;

/** One open schematic or grid: its content, selection and undo history, and every command that changes them. */
export class SchematicEditor {
  readonly type: EditedType;
  private current: EditorState;
  private history: History<SchematicDocument>;
  private readonly notify: (toast: ToastOptions) => void;
  private readonly saver: Saver<SchematicDocument, Result<string>>;
  /** Time of the newest version on the server that this editor knows about. */
  private updatedAt: string;
  /** The result of a retry replaces the error it followed. */
  private readonly saveToastId = randomId();
  private readonly id = randomId();
  private openedSaveId: unknown;
  private readonly listeners = new Set<() => void>();
  /** The document as it would be if the user let go now, while something is being dragged. */
  private preview: { readonly document: SchematicDocument; readonly anchors?: JunctionAnchors } | null = null;
  private cachedLayout: { readonly source: object; readonly layout: Layout; readonly autoSized: readonly PlacedWidget[]; revision: number } | null =
    null;

  /** `save` stores the content and returns the time it was stored. `notify` tells the user something. */
  constructor(
    { content, updatedAt }: StoredVersion,
    save: (content: SavedSchematic, version: SaveVersion) => Promise<Result<string>>,
    notify: (toast: ToastOptions) => void,
    type: EditedType = "schematic",
  ) {
    this.type = type;
    this.notify = notify;
    const { document, skipped } = readDocument(content);
    this.updatedAt = updatedAt;
    this.openedSaveId = content.saveId;
    this.history = createHistory(document);
    this.saver = new Saver(
      (version) => save(saveDocument(version), { editor: this.id, openedSaveId: this.openedSaveId }).catch(() => CONNECTION_LOST),
      (result) => {
        if (result.ok) this.updatedAt = result.value;
        if (!result.ok) {
          notify({
            id: this.saveToastId,
            type: "error",
            title: `Couldn’t save the ${type}`,
            text: result.error,
            stays: true,
            action: { label: "Retry", run: () => this.retrySave() },
          });
        } else if (this.current.saveError) {
          notify({ id: this.saveToastId, type: "success", text: `${type === "grid" ? "Grid" : "Schematic"} saved.` });
        }
        this.update({ saveError: result.ok ? null : result.error });
      },
    );
    this.current = {
      document,
      selectedIds: NOTHING,
      raisesSelection: true,
      isEditing: false,
      isPropertiesOpen: false,
      saveError: null,
    };
    queueMicrotask(() => this.warnAboutSkipped(skipped)); // Later, because editors are made while React renders.
  }

  private warnAboutSkipped(skipped: number) {
    if (skipped === 0) return;
    this.notify({ type: "warning", text: `${countItems(skipped)} could not be read and will be removed by the next change.`, stays: true });
  }

  // State. `subscribe` and `getState` are what React's useSyncExternalStore needs.

  readonly getState = () => this.current;

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  private update(changes: Partial<EditorState>) {
    this.current = { ...this.current, ...changes };
    for (const listener of this.listeners) listener();
  }

  get selectedWidgets(): readonly Widget[] {
    const { document, selectedIds } = this.current;
    return selectedIds.size === 0 ? [] : document.widgets.filter((w) => selectedIds.has(w.id));
  }

  get selectedConnections(): readonly Connection[] {
    const { document, selectedIds } = this.current;
    return selectedIds.size === 0 ? [] : document.connections.filter((c) => selectedIds.has(c.id));
  }

  get canUndo() {
    return this.history.past.length > 0;
  }
  get canRedo() {
    return this.history.future.length > 0;
  }
  get stacking() {
    return stackingOptions(this.current.document.widgets, this.current.selectedIds);
  }

  /** Where everything is now, including what is being dragged. */
  get layout(): Layout {
    const source = this.preview ?? this.current.document;
    const cached = this.cachedLayout;
    const revision = telemetry.revision();
    if (cached?.source === source) {
      // Widgets without a size of their own grow and shrink with the live values they show. Drawing asks for the layout once
      // per item, so they are only measured again when there are new values.
      const isCurrent = cached.revision === revision || cached.autoSized.every(({ widget, rect }) => rectOf(widget).width === rect.width);
      cached.revision = revision;
      if (isCurrent) return cached.layout;
    }

    const { widgets, connections } = this.shownDocument;
    const placed = placeWidgets(widgets);
    const layout = { placed, routes: resolveRoutes(connections, placed, this.preview?.anchors) };
    const autoSized = [...placed.values()].filter(({ widget }) => widget.width === undefined);
    this.cachedLayout = { source, layout, autoSized, revision };
    return layout;
  }

  get shownDocument(): SchematicDocument {
    return this.preview?.document ?? this.current.document;
  }

  /** Call when fonts or symbols change, because sizes and ports depend on them. */
  forgetLayout() {
    this.cachedLayout = null;
  }

  // Changing the document

  /** Whether closing the page now would lose changes. */
  get hasUnsavedChanges() {
    return this.saver.isBusy || this.current.saveError !== null;
  }

  /**
   * Takes over a newer version from the server, unless there are changes here that still have to be saved, or something is being dragged:
   * dropping it would replace the newer version with the older one that the drag started from.
   */
  receive({ content, updatedAt }: StoredVersion) {
    if (updatedAt <= this.updatedAt || this.hasUnsavedChanges || this.preview) return;
    this.updatedAt = updatedAt;
    this.openedSaveId = content.saveId;
    const { document, skipped } = readDocument(content);
    this.warnAboutSkipped(skipped);
    const isSame = JSON.stringify(saveDocument(document)) === JSON.stringify(saveDocument(this.current.document));
    if (isSame) return; // Something else about the node changed, such as its name.
    this.history = createHistory(document);
    this.update({ document });
    this.select(NOTHING);
    if (!this.current.isEditing) return;
    this.notify({
      type: "warning",
      text: `This ${this.type} was changed elsewhere. The newer version is shown now, and earlier steps cannot be undone.`,
    });
  }

  showPreview(document: SchematicDocument, anchors?: JunctionAnchors) {
    this.preview = { document, anchors };
  }

  clearPreview() {
    this.preview = null;
  }

  /** Makes a new version of the document current, adds it to the undo history and saves it. */
  commit(next: SchematicDocument, { anchors, group, saveDelay }: CommitOptions = {}): boolean {
    this.preview = null;
    if (next === this.current.document) return false;
    const document = anchors ? { ...next, connections: applyAnchors(next.connections, placeWidgets(next.widgets), anchors) } : next;
    this.history = record(this.history, document, group);
    this.update({ document });
    this.saver.schedule(this.current.document, saveDelay); // Not `document`, which a listener may have amended.
    return true;
  }

  /** Completes the newest version without a step of its own in the undo history, such as with the place of a tile that was just added. */
  amend(document: SchematicDocument) {
    this.history = { ...this.history, present: document };
    this.update({ document });
    this.saver.schedule(document, SAVE_DELAY_MS);
  }

  retrySave() {
    this.saver.schedule(this.current.document);
  }

  /** Saves changes that are still waiting for a pause. */
  flush() {
    void this.saver.flush();
  }

  /** Remembers where junctions are, so they stay in place when these widgets move. */
  anchorJunctions(movingIds: ReadonlySet<string> = NOTHING): JunctionAnchors {
    return anchorJunctions(this.current.document.connections, this.layout.routes, movingIds);
  }

  /** Changes properties of the selection, or of the given items. */
  edit(patch: PatchSource, ids: ReadonlySet<string> = this.current.selectedIds) {
    const { document } = this.current;
    const example = [...document.widgets, ...document.connections].find(({ id }) => ids.has(id));
    if (!example) return;
    const properties = Object.keys(typeof patch === "function" ? patch(example) : patch);
    const group = `edit:${properties.join()}:${[...ids].join()}`;
    this.commit(patchDocument(document, ids, patch), { anchors: this.anchorJunctions(ids), group, saveDelay: SAVE_DELAY_MS });
  }

  /** Turns each symbol from the angle it has now. */
  rotateSelected(degrees: number) {
    this.edit((item) => (item.kind === "symbol" ? { rotation: item.rotation + degrees } : {}));
  }

  nudge(by: Point) {
    const { document, selectedIds } = this.current;
    const anchors = moveAnchors(this.anchorJunctions(selectedIds), by);
    const group = `nudge:${[...selectedIds].join()}`;
    this.commit(moveWidgets(document, selectedIds, by), { anchors, group, saveDelay: SAVE_DELAY_MS });
  }

  add(parts: SchematicDocument) {
    const added = this.type === "grid" ? tilesOf(parts) : parts;
    if (added.widgets.length < parts.widgets.length) this.notify({ type: "info", text: "Only charts can be added to a grid." });
    if (added.widgets.length === 0) return;
    const { document } = this.current;
    const { widgets, connections } = document;
    this.commit({ ...document, widgets: [...widgets, ...added.widgets], connections: [...connections, ...added.connections] });
    this.select(idsOf([...added.widgets, ...added.connections]), { openProperties: true });
  }

  connect(from: ConnectionEnd, to: ConnectionEnd) {
    const { document } = this.current;
    const connection = createConnection(from, to);
    this.commit({ ...document, connections: [...document.connections, connection] });
    this.select(new Set([connection.id]), { openProperties: true });
  }

  /** Attaches one end of a connection somewhere else. */
  reconnect(id: string, end: "from" | "to", to: ConnectionEnd) {
    const { document } = this.current;
    const anchors = new Map(this.anchorJunctions());
    anchors.delete(id);
    const connections = mapChanged(document.connections, (c) => (c.id === id ? reconnected(c, end, to) : c));
    this.commit({ ...document, connections }, { anchors });
    this.select(new Set([id]), { openProperties: true });
  }

  reverseSelected() {
    const { document, selectedIds } = this.current;
    const connections = reverseConnections(document.connections, selectedIds);
    this.commit(withChanges(document, { ...document, connections }), { anchors: this.anchorJunctions() });
  }

  resetSelectedPaths() {
    const { document, selectedIds } = this.current;
    const connections = resetWaypoints(document.connections, selectedIds);
    this.commit(withChanges(document, { ...document, connections }), { anchors: this.anchorJunctions() });
  }

  reorderSelected(move: StackingMove) {
    const { document, selectedIds } = this.current;
    const widgets = reorder(document.widgets, selectedIds, move);
    if (this.commit(withChanges(document, { ...document, widgets }))) this.update({ raisesSelection: false });
  }

  deleteSelected() {
    this.remove(this.current.selectedIds);
  }

  private remove(ids: ReadonlySet<string>) {
    const { document, blockedIds } = removeItems(this.current.document, ids, this.layout);
    this.commit(document);
    this.select(blockedIds);
    if (blockedIds.size === 0) return;
    const { connections } = document;
    const withBranches = connections.filter(({ id }) => [...blockedIds].some((blockedId) => hangsFrom(id, blockedId, connections)));
    this.notify({
      type: "warning",
      text: "Not deleted, because other lines branch from it.",
      action: { label: `Delete ${withBranches.length} lines`, run: () => this.remove(idsOf(withBranches)) },
    });
  }

  private stepHistory(next: History<SchematicDocument> | null) {
    if (!next) return;
    const before = idsOf(allItems(this.current.document));
    const items = allItems(next.present);
    const restored = items.filter(({ id }) => !before.has(id));
    const { selectedIds } = this.current;
    this.history = next;
    this.update({ document: next.present });
    this.select(idsOf(restored.length > 0 ? restored : items.filter(({ id }) => selectedIds.has(id))));
    this.saver.schedule(this.current.document, SAVE_DELAY_MS);
  }

  undo() {
    this.stepHistory(undo(this.history));
  }

  redo() {
    this.stepHistory(redo(this.history));
  }

  // Copying

  copySelected(isCut = false): boolean {
    const copied = copySelection(this.current.document, this.current.selectedIds);
    if (!copied) return false;
    // What was cut goes back to the same place first. A copy is always shown next to the original.
    const entry: NonNullable<typeof clipboard> = { copied, pasteCount: isCut ? 0 : 1 };
    clipboard = entry;
    const text = encodeBlueprint(saveDocument(copied)).then((encoded) => (entry.text = encoded));
    writeClipboard(text).catch(() =>
      this.notify({ type: "warning", text: "Copied for this window only, because the browser blocked access to the clipboard." }),
    );
    return true;
  }

  cutSelected() {
    if (this.copySelected(true)) this.remove(idsOf(this.selectedWidgets));
  }

  /** Pastes centred on `at`, or next to the previous paste. */
  paste(at?: Point) {
    if (!clipboard) return;
    const { copied } = clipboard;
    const step = { x: PASTE_STEP, y: PASTE_STEP };
    if (!at) {
      this.add(cloneDocument(copied, { x: step.x * clipboard.pasteCount, y: step.y * clipboard.pasteCount }));
      clipboard.pasteCount++;
      return;
    }
    const offset = offsetToCenter(copied, at);
    const isOnOriginals = offset.x === 0 && offset.y === 0 && copied.widgets.every((w) => this.current.document.widgets.includes(w));
    this.add(cloneDocument(copied, isOnOriginals ? step : offset));
  }

  /**
   * Pastes what is on the system clipboard, which may come from another window or installation.
   * Such parts go to `center` when there is no `at`, because their old place may be out of view here.
   * Text that is not a blueprint is ignored in favour of the last copy made in this window. It is null when the browser refused to give it.
   */
  async pasteText(clipboardText: string | null, center: Point, { at, confirmPaste }: { at?: Point; confirmPaste?: ConfirmPaste } = {}) {
    const text = clipboardText?.trim() ?? "";
    if (!this.current.isEditing) {
      if (!isBlueprint(text)) return;
      confirmPaste?.(() => {
        this.setEditing(true);
        return this.pasteText(text, center, { at });
      });
      return;
    }
    let skipped = 0;
    if (isBlueprint(text) && text !== clipboard?.text) {
      const read = readDocument((await decodeBlueprint(text)) ?? {});
      if (!this.current.isEditing) return; // Edit mode was left in the meantime.
      const copied = read.document;
      if (copied.widgets.length === 0) {
        this.notify({ type: "error", text: "Couldn’t paste, because the copied parts are damaged or incomplete." });
        return;
      }
      skipped = read.skipped;
      clipboard = { copied: cloneDocument(copied, offsetToCenter(copied, center)), pasteCount: 0, text };
    }
    if (clipboardText === null) {
      const what = clipboard ? "Pasted the last copy from this window, because the" : "The";
      this.notify({ type: "warning", text: `${what} browser blocked access to the clipboard. Paste with the keyboard instead.` });
    } else if (!clipboard) {
      this.notify(NOTHING_TO_PASTE);
    }
    this.paste(at);
    if (skipped > 0)
      this.notify({ type: "warning", text: `${countItems(skipped)} could not be read and ${skipped === 1 ? "was" : "were"} left out.` });
  }

  duplicateSelected() {
    const copied = copySelection(this.current.document, this.current.selectedIds);
    if (copied) this.add(cloneDocument(copied, { x: PASTE_STEP, y: PASTE_STEP }));
  }

  // Selection and modes

  select(ids: ReadonlySet<string>, { openProperties = false } = {}) {
    const isPropertiesOpen = ids.size > 0 && (openProperties || this.current.isPropertiesOpen);
    this.update({ selectedIds: ids, isPropertiesOpen, raisesSelection: true });
  }

  selectAll() {
    this.select(idsOf(allItems(this.current.document)), { openProperties: true });
  }

  closeProperties() {
    this.update({ isPropertiesOpen: false });
  }

  setEditing(isEditing: boolean) {
    if (isEditing === this.current.isEditing) return;
    if (!isEditing) {
      this.flush();
      this.select(NOTHING);
    }
    this.update({ isEditing });
  }

  toggleEditing() {
    this.setEditing(!this.current.isEditing);
  }

  /** The area covered by the whole schematic, or by the selection. */
  boundsOf(scope: "all" | "selection"): Rect | null {
    const { selectedIds } = this.current;
    const isIncluded = ([id]: readonly [string, unknown]) => scope === "all" || selectedIds.has(id);
    const { placed, routes } = this.layout;
    return unionRects([
      ...[...placed].filter(isIncluded).map(([, { rect }]) => rect),
      ...[...routes].filter(isIncluded).flatMap(([, route]) => boundsOf(route) ?? []),
    ]);
  }
}

/** The parts that a grid can show. */
const tilesOf = ({ widgets }: SchematicDocument): SchematicDocument => ({
  widgets: widgets.filter(({ kind }) => TILE_KINDS.includes(kind)),
  connections: [],
});
const countItems = (count: number) => `${count} ${count === 1 ? "item" : "items"}`;
const allItems = ({ widgets, connections }: SchematicDocument): readonly SchematicItem[] => [...widgets, ...connections];
const idsOf = (items: readonly { readonly id: string }[]): ReadonlySet<string> => new Set(items.map(({ id }) => id));
