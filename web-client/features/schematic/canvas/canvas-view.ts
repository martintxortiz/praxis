import type { Draft } from "../editing/connect.ts";
import { forgetFontMetrics, fontOf } from "../model/text.ts";
import { centerOf, rectsIntersect, type Point, type Rect, type Size } from "../model/geometry.ts";
import type { Guide } from "../editing/snapping.ts";
import type { ConfirmPaste, SchematicEditor } from "../editing/editor.ts";
import { applyWheel, centerOn, fitTo, resetZoom, toCanvas, visibleArea, zoomBy, type Viewport } from "../editing/viewport.ts";
import { planMove, snapPlan } from "../editing/moving.ts";
import { symbolLibrary } from "../symbols/library.ts";
import { channelHistory } from "../../channels/history.ts";
import { telemetry } from "../../channels/telemetry.ts";
import { TIME_RANGES } from "../widgets/chart.ts";
import type { CommandRequest } from "../widgets/command.ts";
import { sourcesOf, staleMs } from "../widgets/source.ts";
import { createAsset, type DraggedAsset } from "../assets.ts";
import { drawCanvas } from "./draw.ts";
import { CLICK_TOLERANCE, pointerWithKeys, screenDistance, trackDrag, type Drag, type PointerInput } from "./drag.ts";
import { controlAt, cursorFor, pick, type Control, type Hover } from "./pick.ts";
import { acceptsPaste, shortcutFor } from "./shortcuts.ts";

const GUIDE_DISPLAY_MS = 900;
const ZOOM_STEP = 1.25;
const ADD_STEP = 20;

/** Shows a schematic on a canvas element: the visible part, what the pointer is over, and the drag in progress. */
export class CanvasView {
  readonly editor: SchematicEditor;
  viewport: Viewport = { x: 0, y: 0, scale: 1 };
  size: Size = { width: 0, height: 0 };

  // What is drawn on top of the schematic.
  hover: Hover | null = null;
  guides: readonly Guide[] = [];
  marquee: Rect | null = null;
  draft: Draft | null = null;
  draggedSegment: number | null = null;
  /** Where the control that has the keyboard focus is. */
  focused: (() => Rect | null) | null = null;

  private canvas: HTMLCanvasElement | null = null;
  private screenPosition: Point | null = null;
  private pointer: PointerInput | null = null;
  private drag: { hidesPorts: boolean; readonly move: (pointer: PointerInput) => void; readonly stop: () => void } | null = null;
  private isSpaceHeld = false;
  private wasEditing = false;
  private frame: number | null = null;
  private guideTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly channelSubscriptions = new Map<string, () => void>();

  private readonly send: (request: CommandRequest) => void;

  constructor(editor: SchematicEditor, send: (request: CommandRequest) => void) {
    this.editor = editor;
    this.send = send;
  }

  /** Starts drawing and listening. Returns the function that stops it. */
  mount(canvas: HTMLCanvasElement, confirmPaste: ConfirmPaste): () => void {
    this.canvas = canvas;
    const listening = new AbortController();
    const { signal } = listening;
    const resizeObserver = new ResizeObserver(() => this.resize(canvas));
    resizeObserver.observe(canvas);
    canvas.addEventListener("wheel", (e) => this.handleWheel(e), { passive: false, signal });
    window.addEventListener("keydown", (e) => this.handleKey(e), { signal });
    window.addEventListener("keyup", (e) => this.handleKey(e), { signal });
    window.addEventListener("paste", (e) => this.handlePaste(e, confirmPaste), { signal });
    window.addEventListener("blur", () => this.setSpaceHeld(false), { signal });
    const stopWatchingEditor = this.editor.subscribe(() => this.handleEditorChange());
    const stopWatchingSymbols = symbolLibrary.subscribe(() => this.refresh());
    this.handleEditorChange();
    this.loadFont(signal);

    return () => {
      listening.abort();
      resizeObserver.disconnect();
      stopWatchingEditor();
      stopWatchingSymbols();
      this.endDrag();
      clearTimeout(this.guideTimer);
      if (this.frame !== null) cancelAnimationFrame(this.frame);
      this.frame = null;
      for (const unsubscribe of this.channelSubscriptions.values()) unsubscribe();
      this.channelSubscriptions.clear();
      this.editor.flush();
      this.canvas = null;
    };
  }

  /** Text was measured with a fallback font if the real one was not loaded yet. */
  private async loadFont(signal: AbortSignal) {
    await document.fonts.load(fontOf(18)).catch(() => []);
    if (signal.aborted) return;
    forgetFontMetrics();
    this.refresh();
  }

  /** Measures and draws everything again, after something outside the document changed. */
  refresh() {
    this.editor.forgetLayout();
    this.redraw();
  }

  private handleEditorChange() {
    const { isEditing } = this.editor.getState();
    if (this.wasEditing && !isEditing) this.endDrag();
    if (this.wasEditing !== isEditing) this.updateHover();
    this.wasEditing = isEditing;
    this.watchChannels();
    this.redraw();
  }

  /** Redraws whenever a channel shown on the schematic has a new value or becomes stale. */
  private watchChannels() {
    const shown = new Map<string, () => () => void>();
    for (const w of this.editor.getState().document.widgets) {
      for (const source of sourcesOf(w)) {
        const { channel } = source;
        if (w.kind === "chart") {
          const range = TIME_RANGES[w.timeRange]; // Charts redraw all the time, so they do not have to hear about staleness.
          shown.set(`${channel} ${range}`, () => channelHistory.subscribe(channel, range, this.redraw));
        } else {
          shown.set(`${channel} stale ${source.staleAfter}`, () => telemetry.subscribe(channel, this.redraw, staleMs(source)));
        }
      }
    }
    // The new ones first, because the value of a channel is forgotten as soon as nobody listens to it.
    for (const [key, subscribe] of shown) {
      if (!this.channelSubscriptions.has(key)) this.channelSubscriptions.set(key, subscribe());
    }
    for (const [key, unsubscribe] of this.channelSubscriptions) {
      if (shown.has(key)) continue;
      unsubscribe();
      this.channelSubscriptions.delete(key);
    }
  }

  readonly redraw = () => {
    this.frame ??= requestAnimationFrame(this.draw);
  };

  private readonly draw = () => {
    this.frame = null;
    if (this.canvas && this.size.width > 0) drawCanvas(this.canvas, this);
  };

  /** Keeps the schematic in the same place on screen when panels beside the canvas open or close. */
  private resize(canvas: HTMLCanvasElement) {
    const { left, top, width, height } = canvas.getBoundingClientRect();
    if (width <= 0 || height <= 0) return;
    const { x, y } = this.viewport;
    this.viewport = this.screenPosition
      ? { ...this.viewport, x: x - (left - this.screenPosition.x), y: y - (top - this.screenPosition.y) }
      : { x: Math.round(width / 2), y: Math.round(height / 2), scale: 1 };
    this.screenPosition = { x: left, y: top };
    this.size = { width, height };
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.draw(); // Straight away, because resizing a canvas clears it.
  }

  // Coordinates and zoom

  private toScreen({ clientX, clientY }: Pick<PointerInput, "clientX" | "clientY">): Point {
    const { left, top } = this.canvas?.getBoundingClientRect() ?? { left: 0, top: 0 };
    return { x: clientX - left, y: clientY - top };
  }

  toCanvas(pointer: Pick<PointerInput, "clientX" | "clientY">): Point {
    return toCanvas(this.viewport, this.toScreen(pointer));
  }

  get visible(): Rect {
    return visibleArea(this.viewport, this.size);
  }

  setViewport(viewport: Viewport) {
    this.viewport = viewport;
    this.redraw();
  }

  private handleWheel(e: WheelEvent) {
    e.preventDefault();
    this.guides = [];
    this.setViewport(applyWheel(this.viewport, e, this.toScreen(e)));
    if (this.pointer) this.drag?.move(this.pointer); // What is dragged stays under the pointer.
  }

  zoom(direction: "in" | "out") {
    const center = { x: this.size.width / 2, y: this.size.height / 2 };
    this.setViewport(zoomBy(this.viewport, direction === "in" ? ZOOM_STEP : 1 / ZOOM_STEP, center));
  }

  resetZoom() {
    this.setViewport(resetZoom(this.viewport, this.size));
  }

  zoomToFit(scope: "all" | "selection") {
    const bounds = this.editor.boundsOf(scope);
    if (bounds) this.setViewport(fitTo(bounds, this.size, scope === "all" ? { padding: 48, maxScale: 1.5 } : { padding: 64, maxScale: 2 }));
  }

  /** Outlines what has the keyboard focus, and brings it into view. */
  showFocus(rectOf: (() => Rect | null) | null) {
    this.focused = rectOf;
    const rect = rectOf?.();
    if (rect && !rectsIntersect(rect, this.visible)) this.viewport = centerOn(this.viewport, this.size, centerOf(rect));
    this.redraw();
  }

  focusCanvas() {
    this.canvas?.focus();
  }

  /** Adds an asset in the middle of the screen, or a little further when there already is one. */
  addAsset(asset: DraggedAsset) {
    const { widgets } = this.editor.getState().document;
    const widget = createAsset(asset, centerOf(this.visible));
    if (!widget) return;
    let { x, y } = widget;
    while (widgets.some((other) => other.x === x && other.y === y)) [x, y] = [x + ADD_STEP, y + ADD_STEP];
    this.editor.add({ widgets: [{ ...widget, x, y }], connections: [] });
  }

  /** Moves the selection and briefly shows what it lines up with. */
  nudge(by: Point) {
    const { document, selectedIds } = this.editor.getState();
    const plan = planMove(this.editor.layout, document.connections, selectedIds, this.visible);
    this.editor.nudge(by);
    this.guides = plan ? snapPlan(plan, by, { x: 0, y: 0 }).guides : [];
    clearTimeout(this.guideTimer);
    this.guideTimer = setTimeout(() => {
      if (this.drag) return;
      this.guides = [];
      this.redraw();
    }, GUIDE_DISPLAY_MS);
  }

  // Pointer

  get isDragging() {
    return this.drag !== null;
  }

  /** While space is held, dragging moves the view instead of the schematic. */
  get isPanning() {
    return this.isSpaceHeld || !this.editor.getState().isEditing;
  }

  /** Where the user points to read a value, such as on a chart. */
  get readingPoint(): Point | null {
    return this.pointer && !this.drag && !this.editor.getState().isEditing ? this.toCanvas(this.pointer) : null;
  }

  /** What a click does while the schematic is not being edited, such as opening a valve. */
  clickActionAt(pointer: PointerInput): (() => void) | null {
    const isViewing = !this.editor.getState().isEditing && !this.isSpaceHeld;
    const found = isViewing && controlAt(this.editor, this.toCanvas(pointer), this.viewport.scale);
    return found ? () => this.pressControl(found.widgetId, found.control) : null;
  }

  /** Commands leave the schematic as it is, so what it shows only changes when the device reports it. */
  pressControl(widgetId: string, control: Control) {
    if ("send" in control) this.send(control.send);
    else this.editor.edit(control.change, new Set([widgetId]));
  }

  get showsHandles() {
    return !this.isPanning && !this.drag?.hidesPorts;
  }

  setCursor(cursor: string) {
    if (this.canvas) this.canvas.style.cursor = cursor;
  }

  movePointer(pointer: PointerInput | null) {
    this.pointer = pointer;
    this.updateHover();
  }

  private updateHover() {
    if (this.drag) return;
    const { pointer, viewport, editor } = this;
    if (!pointer || this.isPanning) {
      this.hover = null;
      this.setCursor(this.isSpaceHeld ? "grab" : pointer && this.clickActionAt(pointer) ? "pointer" : "");
    } else {
      this.hover = pick(editor, this.toCanvas(pointer), viewport.scale, pointer, this.hover?.widgetId ?? null);
      this.setCursor(cursorFor(this.hover.target));
    }
    this.redraw();
  }

  startDrag(start: PointerInput, drag: Drag) {
    this.endDrag();
    let hasMoved = false;
    const move = (pointer: PointerInput) => {
      this.pointer = pointer;
      hasMoved ||= screenDistance(start, pointer) > CLICK_TOLERANCE;
      if (!hasMoved) return;
      // Not before the first move, so that ports do not flicker on a click.
      if (this.drag) this.drag.hidesPorts = drag.hidesPorts ?? false;
      drag.move(pointer);
      this.redraw();
    };
    const finish = (after?: () => void) => {
      this.endDrag();
      after?.();
      this.updateHover();
    };
    const stop = trackDrag(start, {
      move,
      drop: () => finish(hasMoved ? drag.drop : drag.click),
      cancel: () => finish(hasMoved ? drag.cancel : undefined),
    });
    clearTimeout(this.guideTimer);
    this.guides = [];
    this.drag = { hidesPorts: false, move, stop };
    this.setCursor(drag.cursor);
    this.redraw();
  }

  /** Stops following the pointer and removes everything that was only shown during the drag. */
  private endDrag() {
    if (!this.drag) return;
    this.drag.stop();
    this.drag = null;
    this.editor.clearPreview();
    this.guides = [];
    this.marquee = this.draft = this.draggedSegment = null;
  }

  // Keyboard

  /** Space is held to pan. */
  setSpaceHeld(isHeld: boolean) {
    if (isHeld === this.isSpaceHeld) return;
    this.isSpaceHeld = isHeld;
    this.updateHover();
  }

  private handlePaste(e: ClipboardEvent, confirmPaste: ConfirmPaste) {
    if (e.defaultPrevented || !acceptsPaste(this)) return;
    e.preventDefault();
    void this.editor.pasteText(e.clipboardData?.getData("text/plain") ?? null, centerOf(this.visible), { confirmPaste });
  }

  /** Pastes from the menu. Without access to the clipboard, only what was copied in this window can be pasted. */
  async pasteAt(point: Point) {
    const text = await navigator.clipboard?.readText().catch(() => null);
    await this.editor.pasteText(text ?? null, point, { at: point });
  }

  private handleKey(e: KeyboardEvent) {
    if (e.key === "Shift" || e.key === "Alt") {
      if (this.pointer) this.movePointer(pointerWithKeys(this.pointer, e));
    } else if (e.type === "keyup") {
      if (e.code === "Space") this.setSpaceHeld(false);
    } else {
      const action = shortcutFor(this, e);
      if (!action) return;
      e.preventDefault();
      action();
    }
  }
}
