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
  saveDocument,
  stackingOptions,
  withChanges,
  type PatchSource,
  type SavedSchematic,
  type SchematicDocument,
  type SchematicItem,
  type StackingMove,
} from "../model/document.ts";
import { boundsOf, pointOn, unionRects, type Axis, type Point, type Rect } from "../model/geometry.ts";
import { placeWidgets, type Layout, type PlacedWidget } from "../model/ports.ts";
import { snapToGrid, toStep } from "../model/steps.ts";
import { LIMITS } from "../model/style.ts";
import { anchorJunctions, mapAnchors, moveAnchors, type JunctionAnchors } from "../routing/junctions.ts";
import { applyAnchors, resolveRoutes } from "../routing/routes.ts";
import { CONNECTION_LOST, type Result } from "../../../lib/result.ts";
import { currentInteraction } from "../../../lib/interaction.ts";
import { clamp, randomId, roundTo } from "../../../lib/values.ts";
import { TILE_KINDS, rectOf, type Widget } from "../widgets/registry.ts";
import { alignedPositions, distributedPositions, turnWidgets, type Alignment, type Turn } from "./arrange.ts";
import { keepEnds } from "./attach.ts";
import { decodeBlueprint, encodeBlueprint, isBlueprint, writeClipboard } from "./blueprint.ts";
import { createHistory, record, redo, undo, type History } from "./history.ts";
import { settle } from "./moving.ts";
import { removeItems } from "./remove.ts";
import { Saver } from "./saver.ts";
import { alignToSteps } from "./tidy.ts";

export type EditedType = "schematic" | "grid";

export interface EditorState {
  readonly document: SchematicDocument;
  readonly selectedIds: ReadonlySet<string>;
  readonly raisesSelection: boolean;
  readonly isEditing: boolean;
  readonly isPropertiesOpen: boolean;
  readonly saveError: string | null;
}

interface CommitOptions {
  readonly anchors?: JunctionAnchors;
  readonly group?: string;
  readonly saveDelay?: number;
  readonly state?: Partial<EditorState>;
}

interface StoredVersion {
  readonly content: Readonly<Record<string, unknown>>;
  readonly updatedAt: string;
}

export interface SaveVersion {
  readonly editor: string;
  readonly openedSaveId: unknown;
}

const NOTHING: ReadonlySet<string> = new Set();
const SAVE_DELAY_MS = 250;
const PASTE_STEP = 20;

export const NOTHING_TO_PASTE: ToastOptions = { type: "info", text: "There are no copied parts to paste." };

export type ConfirmPaste = (paste: () => Promise<void>) => void;

let clipboard: { readonly copied: SchematicDocument; pasteCount: number; text?: string } | null = null;

export class SchematicEditor {
  readonly type: EditedType;
  private current: EditorState;
  private history: History<SchematicDocument>;
  private readonly notify: (toast: ToastOptions) => void;
  private readonly saver: Saver<SchematicDocument, Result<string>>;
  private updatedAt: string;
  private readonly saveToastId = randomId();
  private readonly id = randomId();
  private openedSaveId: unknown;
  private readonly listeners = new Set<() => void>();
  private preview: { readonly document: SchematicDocument; readonly anchors?: JunctionAnchors } | null = null;
  private cachedLayout: { readonly source: object; readonly layout: Layout; readonly autoSized: readonly PlacedWidget[]; revision: number } | null =
    null;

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
    queueMicrotask(() => this.warnAboutSkipped(skipped));
  }

  private warnAboutSkipped(skipped: number) {
    if (skipped === 0) return;
    this.notify({ type: "warning", text: `${countItems(skipped)} could not be read and will be removed by the next change.`, stays: true });
  }

  readonly getState = () => this.current;

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  private update(changes: Partial<EditorState>) {
    this.current = { ...this.current, ...changes };
    for (const listener of this.listeners) listener();
  }

  private selectionState(ids: ReadonlySet<string>, openProperties = false): Partial<EditorState> {
    return { selectedIds: ids, isPropertiesOpen: ids.size > 0 && (openProperties || this.current.isPropertiesOpen), raisesSelection: true };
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

  get layout(): Layout {
    const source = this.preview ?? this.current.document;
    const cached = this.cachedLayout;
    const revision = telemetry.revision();
    if (cached?.source === source) {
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

  forgetLayout() {
    this.cachedLayout = null;
  }

  get hasUnsavedChanges() {
    return this.saver.isBusy || this.current.saveError !== null;
  }

  receive({ content, updatedAt }: StoredVersion) {
    if (!isNewerTimestamp(updatedAt, this.updatedAt) || this.hasUnsavedChanges || this.preview) return;
    this.updatedAt = updatedAt;
    this.openedSaveId = content.saveId;
    const { document, skipped } = readDocument(content);
    this.warnAboutSkipped(skipped);
    const isSame = JSON.stringify(saveDocument(document)) === JSON.stringify(saveDocument(this.current.document));
    if (isSame) return;
    this.history = createHistory(document);
    this.update({ document, ...this.selectionState(NOTHING) });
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

  commit(next: SchematicDocument, { anchors, group, saveDelay, state }: CommitOptions = {}): boolean {
    this.preview = null;
    if (next === this.current.document) return false;
    const document = anchors ? { ...next, connections: applyAnchors(next.connections, placeWidgets(next.widgets), anchors) } : next;
    this.history = record(this.history, document, { group, interaction: currentInteraction(), isSame: isSameDocument });
    this.update({ ...state, document: this.history.present });
    this.saver.schedule(this.current.document, saveDelay);
    return true;
  }

  amend(document: SchematicDocument) {
    this.history = { ...this.history, present: document };
    this.update({ document });
    this.saver.schedule(document, SAVE_DELAY_MS);
  }

  retrySave() {
    this.saver.schedule(this.current.document);
  }

  flush() {
    void this.saver.flush();
  }

  anchorJunctions(movingIds: ReadonlySet<string> = NOTHING): JunctionAnchors {
    return anchorJunctions(this.current.document.connections, this.layout.routes, movingIds);
  }

  editLocal(patch: PatchSource, ids: ReadonlySet<string>) {
    const { document } = this.current;
    const patched = patchDocument(document, ids, patch);
    if (isSameDocument(document, patched)) return;
    this.update({ document: patched });
  }

  edit(patch: PatchSource, ids: ReadonlySet<string> = this.current.selectedIds) {
    const { document } = this.current;
    const example = allItems(document).find(({ id }) => ids.has(id));
    if (!example) return;
    const properties = Object.keys(typeof patch === "function" ? patch(example) : patch);
    const group = `edit:${properties.join()}:${[...ids].join()}`;
    const patched = patchDocument(document, ids, patch);
    const placed = ({ widgets }: SchematicDocument) => placeWidgets(widgets.filter(({ id }) => ids.has(id)));
    const connections = keepEnds(patched.connections, placed(document), placed(patched));
    this.commit(withChanges(document, { ...patched, connections }), { anchors: this.anchorJunctions(ids), group, saveDelay: SAVE_DELAY_MS });
  }

  turnSelected(turn: Turn) {
    const { document, selectedIds } = this.current;
    const turned = turnWidgets(document, this.selectedWidgets, turn);
    if (isSameDocument(document, turned.document)) return;
    const anchors = mapAnchors(this.anchorJunctions(selectedIds), turned.follow);
    const group = `turn:${turn}:${[...selectedIds].join()}`;
    this.commit(turned.document, { anchors, group, saveDelay: SAVE_DELAY_MS });
  }

  alignSelected(axis: Axis, alignment: Alignment) {
    this.place(axis, alignedPositions(this.selectedWidgets, axis, alignment, snapToGrid.isOn() ? toStep : undefined));
  }

  distributeSelected(axis: Axis) {
    this.place(axis, distributedPositions(this.selectedWidgets, axis, snapToGrid.isOn() ? toStep : undefined));
  }

  alignToGrid() {
    const { document, selectedIds } = this.current;
    const ids = selectedIds.size > 0 ? selectedIds : idsOf(allItems(document));
    if (ids.size === 0) return;
    const { document: aligned, anchors } = alignToSteps(document, this.layout, ids);
    const next = { ...aligned, connections: applyAnchors(aligned.connections, placeWidgets(aligned.widgets), anchors) };
    if (isSameDocument(document, next)) return;
    this.commit(next);
  }

  nudge(by: Point) {
    const { document, selectedIds } = this.current;
    const anchors = moveAnchors(this.anchorJunctions(selectedIds), by);
    const group = `nudge:${[...selectedIds].join()}`;
    this.commit(moveWidgets(document, selectedIds, by), { anchors, group, saveDelay: SAVE_DELAY_MS });
  }

  // Puts each widget at its own position along one axis. Widgets that move equally far keep the shape of the lines between them.
  place(axis: Axis, positions: ReadonlyMap<string, number>) {
    const { document } = this.current;
    const moves = document.widgets.flatMap((widget) => {
      const position = positions.get(widget.id);
      return position === undefined ? [] : [{ id: widget.id, by: pointOn(axis, clamp(roundTo(position, 2), ...LIMITS.position) - widget[axis], 0) }];
    });
    if (moves.length === 0) return;
    const ids = new Set(positions.keys());
    const [{ by }] = moves;
    const isTogether = moves.every((move) => move.by[axis] === by[axis]);
    const moved = isTogether
      ? moveWidgets(document, ids, by)
      : moves.reduce((next, move) => moveWidgets(next, new Set([move.id]), move.by), document);
    const anchors = this.anchorJunctions(ids);
    const group = `place:${axis}:${[...ids].join()}`;
    this.commit(moved, { anchors: isTogether ? moveAnchors(anchors, by) : anchors, group, saveDelay: SAVE_DELAY_MS });
  }

  add(parts: SchematicDocument, { snaps = snapToGrid.isOn() } = {}) {
    const added = this.type === "grid" ? tilesOf(parts) : snaps ? settle(parts) : parts;
    if (added.widgets.length < parts.widgets.length) this.notify({ type: "info", text: "Only charts can be added to a grid." });
    if (added.widgets.length === 0) return;
    const { document } = this.current;
    const { widgets, connections } = document;
    this.commit(
      { ...document, widgets: [...widgets, ...added.widgets], connections: [...connections, ...added.connections] },
      { state: this.selectionState(idsOf(allItems(added)), true) },
    );
  }

  connect(from: ConnectionEnd, to: ConnectionEnd) {
    const { document } = this.current;
    const connection = createConnection(from, to);
    this.commit({ ...document, connections: [...document.connections, connection] }, { state: this.selectionState(new Set([connection.id]), true) });
  }

  reconnect(id: string, end: "from" | "to", to: ConnectionEnd) {
    const { document } = this.current;
    const anchors = new Map(this.anchorJunctions());
    anchors.delete(id);
    const connections = mapChanged(document.connections, (c) => (c.id === id ? reconnected(c, end, to) : c));
    this.commit({ ...document, connections }, { anchors, state: this.selectionState(new Set([id]), true) });
  }

  resetSelectedPaths() {
    const { document, selectedIds } = this.current;
    const connections = resetWaypoints(document.connections, selectedIds);
    this.commit(withChanges(document, { ...document, connections }), { anchors: this.anchorJunctions() });
  }

  reorderSelected(move: StackingMove) {
    const { document, selectedIds } = this.current;
    const widgets = reorder(document.widgets, selectedIds, move);
    this.commit(withChanges(document, { ...document, widgets }), { state: { raisesSelection: false } });
  }

  deleteSelected() {
    this.remove(this.current.selectedIds);
  }

  private remove(ids: ReadonlySet<string>) {
    const { document, blockedIds } = removeItems(this.current.document, ids, this.layout);
    const selection = this.selectionState(blockedIds);
    if (!this.commit(document, { state: selection })) this.update(selection);
    if (blockedIds.size === 0) return;
    const { connections } = document;
    const withBranches = connections.filter(({ id }) => [...blockedIds].some((blockedId) => hangsFrom(id, blockedId, connections)));
    const wasEditing = this.current.isEditing;
    this.notify({
      type: "warning",
      text: "Not deleted, because other lines branch from it.",
      action: {
        label: `Delete ${withBranches.length} lines`,
        run: () => {
          if (wasEditing && !this.current.isEditing) return;
          this.remove(idsOf(withBranches));
        },
      },
    });
  }

  private stepHistory(next: History<SchematicDocument> | null) {
    if (!next) return;
    const before = idsOf(allItems(this.current.document));
    const items = allItems(next.present);
    const restored = items.filter(({ id }) => !before.has(id));
    const { selectedIds } = this.current;
    this.history = next;
    this.update({
      document: next.present,
      ...this.selectionState(idsOf(restored.length > 0 ? restored : items.filter(({ id }) => selectedIds.has(id)))),
    });
    this.saver.schedule(this.current.document, SAVE_DELAY_MS);
  }

  undo() {
    this.stepHistory(undo(this.history));
  }

  redo() {
    this.stepHistory(redo(this.history));
  }

  copySelected(isCut = false): boolean {
    const copied = copySelection(this.current.document, this.current.selectedIds);
    if (!copied) return false;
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
      if (!this.current.isEditing) return;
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

  select(ids: ReadonlySet<string>, { openProperties = false } = {}) {
    this.update(this.selectionState(ids, openProperties));
  }

  selectAll() {
    this.select(idsOf(allItems(this.current.document)), { openProperties: true });
  }

  closeProperties() {
    this.update({ isPropertiesOpen: false });
  }

  setEditing(isEditing: boolean) {
    if (isEditing === this.current.isEditing) return;
    if (!isEditing) this.flush();
    this.update({ isEditing, ...(!isEditing && this.selectionState(NOTHING)) });
  }

  toggleEditing() {
    this.setEditing(!this.current.isEditing);
  }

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

const tilesOf = ({ widgets }: SchematicDocument): SchematicDocument => ({
  widgets: widgets.filter(({ kind }) => TILE_KINDS.includes(kind)),
  connections: [],
});
const countItems = (count: number) => `${count} ${count === 1 ? "item" : "items"}`;
const isSameList = (a: readonly SchematicItem[], b: readonly SchematicItem[]) =>
  a.length === b.length && a.every((item, i) => item === b[i] || JSON.stringify(item) === JSON.stringify(b[i]));
function timestampParts(iso: string): readonly [number, number] | null {
  const millis = Date.parse(iso);
  if (!Number.isFinite(millis)) return null;
  const fraction = /\.(\d+)/.exec(iso)?.[1] ?? "";
  const subMillis = Number(fraction.slice(3, 6).padEnd(3, "0"));
  return [millis, subMillis];
}

function isNewerTimestamp(next: string, current: string): boolean {
  if (!current) return Boolean(next);
  const a = timestampParts(next);
  const b = timestampParts(current);
  if (!a || !b) return next > current;
  return a[0] !== b[0] ? a[0] > b[0] : a[1] > b[1];
}

const isSameDocument = (a: SchematicDocument, b: SchematicDocument) => isSameList(a.widgets, b.widgets) && isSameList(a.connections, b.connections);
const allItems = ({ widgets, connections }: SchematicDocument): readonly SchematicItem[] => [...widgets, ...connections];
const idsOf = (items: readonly { readonly id: string }[]): ReadonlySet<string> => new Set(items.map(({ id }) => id));
