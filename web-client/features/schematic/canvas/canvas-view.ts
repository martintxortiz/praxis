import { subscribeTheme } from "../../../lib/theme.ts";
import { clock } from "../../timeline/clock.ts";
import { timeline } from "../../timeline/timeline.ts";
import type { Draft } from "../editing/connect.ts";
import type { SchematicDocument } from "../model/document.ts";
import { loadFont } from "../model/text.ts";
import { centerOf, pointInRect, pointOn, rectsIntersect, type Axis, type Point, type Rect, type Size } from "../model/geometry.ts";
import type { Guide } from "../editing/snapping.ts";
import { readClipboard } from "../editing/blueprint.ts";
import type { ConfirmPaste, SchematicEditor } from "../editing/editor.ts";
import { applyWheel, centerOn, fitTo, resetZoom, toCanvas, visibleArea, zoomBy, type Viewport } from "../editing/viewport.ts";
import { planMove, settle, snapPlan, stepsFrom } from "../editing/moving.ts";
import { snapToGrid, type Snapping } from "../model/steps.ts";
import { symbolLibrary } from "../symbols/library.ts";
import { ChartTime } from "../widgets/chart-time.ts";
import { clamp } from "../../../lib/values.ts";
import type { CommandRequest } from "../widgets/command.ts";
import { createAsset, type DraggedAsset } from "../assets.ts";
import type { EditorView } from "../editor-view.ts";
import { ChannelWatch } from "./channel-watch.ts";
import { drawCanvas } from "./draw.ts";
import { CLICK_TOLERANCE, MODIFIERS, pointerWithKeys, screenDistance, trackDrag, type Drag, type PointerInput } from "./drag.ts";
import { bodyAt, controlAt, controlsOf, cursorFor, pick, type Control, type Hover } from "./pick.ts";
import { acceptsPaste, shortcutFor } from "./shortcuts.ts";

const GUIDE_DISPLAY_MS = 900;
const ZOOM_SETTLE_MS = 260;
const ZOOM_STEP = 1.25;
const ADD_STEP = 20;
const OPENING_FIT = 1;
const SCROLL = { reach: 60, pixelsPerMs: 0.015 };

export interface Readout {
  readonly text: string;
  readonly rect: Rect;
}

export class CanvasView implements EditorView {
  readonly editor: SchematicEditor;
  viewport: Viewport = { x: 0, y: 0, scale: 1 };
  size: Size = { width: 0, height: 0 };

  hover: Hover | null = null;
  guides: readonly Guide[] = [];
  marquee: Rect | null = null;
  draft: Draft | null = null;
  draggedSegment: number | null = null;
  readout: Readout | null = null;
  focused: (() => Rect | null) | null = null;
  // The parts that are dragged here from a panel, at the place where they will land.
  arriving: SchematicDocument | null = null;
  readonly chartTime = new ChartTime(
    () => this.redraw(),
    timeline,
    () => this.watchChannels(),
  );

  private canvas: HTMLCanvasElement | null = null;
  private screenPosition: Point | null = null;
  // The largest scale of a view that shows the whole drawing. It is null once the user moved or zoomed the view.
  private fittedUpTo: number | null = OPENING_FIT;
  private scrolling: number | null = null;
  private pointer: PointerInput | null = null;
  private drag: { hidesPorts: boolean; readonly move: (pointer: PointerInput) => void; readonly stop: () => void } | null = null;
  private isSpaceHeld = false;
  private wasEditing = false;
  private frame: number | null = null;
  private guideTimer: ReturnType<typeof setTimeout> | undefined;
  private zoomTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly channels = new ChannelWatch(() => this.redraw());

  send?: (request: CommandRequest) => void;

  constructor(editor: SchematicEditor, send?: (request: CommandRequest) => void) {
    this.editor = editor;
    this.send = send;
  }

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
    const stopWatchingTheme = subscribeTheme(() => this.redraw());
    const stopWatchingClock = clock.subscribe(() => this.redraw());
    const stopWatchingPoint = timeline.onPoint(() => this.redraw());
    const stopWatchingGrid = snapToGrid.subscribe(() => this.updateHover());
    this.handleEditorChange();
    void loadFont().then(() => {
      if (!signal.aborted) this.refresh();
    });

    return () => {
      listening.abort();
      resizeObserver.disconnect();
      stopWatchingEditor();
      stopWatchingSymbols();
      stopWatchingTheme();
      stopWatchingClock();
      stopWatchingGrid();
      this.endDrag();
      clearTimeout(this.guideTimer);
      clearTimeout(this.zoomTimer);
      if (this.frame !== null) cancelAnimationFrame(this.frame);
      this.frame = null;
      this.channels.stop();
      stopWatchingPoint();
      this.chartTime.leave();
      this.editor.flush();
      this.canvas = null;
    };
  }

  refresh() {
    this.editor.forgetLayout();
    this.redraw();
  }

  private handleEditorChange() {
    const { isEditing } = this.editor.getState();
    if (this.wasEditing && !isEditing) this.endDrag();
    if (this.wasEditing !== isEditing) this.updateHover();
    // In edit mode the charts look as they are saved.
    if (isEditing) {
      timeline.point(null);
      this.chartTime.resetAll();
    }
    this.wasEditing = isEditing;
    this.watchChannels();
    this.redraw();
  }

  private watchChannels() {
    this.channels.update(this.editor.getState().document.widgets, this.chartTime.liveLengthsOf);
  }

  readonly redraw = () => {
    this.frame ??= requestAnimationFrame(this.draw);
  };

  private readonly draw = () => {
    this.frame = null;
    if (this.canvas && this.size.width > 0) drawCanvas(this.canvas, this);
  };

  private resize(canvas: HTMLCanvasElement) {
    const { left, top, width, height } = canvas.getBoundingClientRect();
    if (width <= 0 || height <= 0) return;
    if (this.fittedUpTo !== null && !this.drag) this.viewport = this.fitAll({ width, height }, this.fittedUpTo);
    else if (this.screenPosition) {
      const { x, y } = this.viewport;
      this.viewport = { ...this.viewport, x: x - (left - this.screenPosition.x), y: y - (top - this.screenPosition.y) };
    }
    this.screenPosition = { x: left, y: top };
    this.size = { width, height };
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.draw();
  }

  toScreen({ clientX, clientY }: Pick<PointerInput, "clientX" | "clientY">): Point {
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
    const scaleChanged = viewport.scale !== this.viewport.scale;
    this.viewport = viewport;
    this.fittedUpTo = null;
    this.redraw();
    if (scaleChanged) {
      clearTimeout(this.zoomTimer);
      this.zoomTimer = setTimeout(() => this.redraw(), ZOOM_SETTLE_MS);
    }
  }

  private fitAll(size: Size, maxScale: number): Viewport {
    const bounds = this.editor.boundsOf("all") ?? { x: 0, y: 0, width: 0, height: 0 };
    return fitTo(bounds, size, { padding: 48, maxScale });
  }

  private handleWheel(e: WheelEvent) {
    e.preventDefault();
    this.guides = [];
    this.setViewport(applyWheel(this.viewport, e, this.toScreen(e)));
    if (this.pointer) this.drag?.move(this.pointer);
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
    if (!bounds) return;
    this.setViewport(scope === "all" ? this.fitAll(this.size, 1.5) : fitTo(bounds, this.size, { padding: 64, maxScale: 2 }));
    if (scope === "all") this.fittedUpTo = 1.5;
  }

  showFocus(rectOf: (() => Rect | null) | null) {
    this.focused = rectOf;
    const rect = rectOf?.();
    if (rect && !rectsIntersect(rect, this.visible)) this.setViewport(centerOn(this.viewport, this.size, centerOf(rect)));
    this.redraw();
  }

  showArriving(parts: SchematicDocument | null) {
    if (this.arriving === parts) return;
    this.arriving = parts;
    this.redraw();
  }

  focusCanvas() {
    this.canvas?.focus();
  }

  addAsset(asset: DraggedAsset) {
    const { widgets } = this.editor.getState().document;
    const widget = createAsset(asset, centerOf(this.visible));
    if (!widget) return;
    const parts = { widgets: [widget], connections: [] };
    let { x, y } = snapToGrid.isOn() ? settle(parts).widgets[0] : widget;
    while (widgets.some((other) => other.x === x && other.y === y)) [x, y] = [x + ADD_STEP, y + ADD_STEP];
    this.editor.add({ widgets: [{ ...widget, x, y }], connections: [] }, { snaps: false });
  }

  // Alt turns snapping off for every kind of drag.
  snappingFor({ altKey }: { readonly altKey: boolean }): Snapping {
    if (altKey) return "off";
    return snapToGrid.isOn() ? "steps" : "guides";
  }

  // Moves the selection by steps of the grid, or by pixels while snapping is off.
  nudge(axis: Axis, count: number) {
    const { document, selectedIds } = this.editor.getState();
    const plan = planMove(this.editor.layout, document.connections, selectedIds, this.visible);
    if (!plan) return;
    const by = pointOn(axis, snapToGrid.isOn() ? stepsFrom(plan.anchor, axis, count) : count, 0);
    this.editor.nudge(by);
    this.guides = snapPlan(plan, by, snapToGrid.isOn() ? "steps" : { x: 0, y: 0 }).guides;
    clearTimeout(this.guideTimer);
    this.guideTimer = setTimeout(() => {
      if (this.drag) return;
      this.guides = [];
      this.redraw();
    }, GUIDE_DISPLAY_MS);
  }

  get isDragging() {
    return this.drag !== null;
  }

  get isPanning() {
    return this.isSpaceHeld || !this.editor.getState().isEditing;
  }

  get readingPoint(): Point | null {
    return this.pointer && !this.drag && !this.editor.getState().isEditing ? this.toCanvas(this.pointer) : null;
  }

  get pointedWidget(): { readonly id: string; readonly point: Point } | null {
    const { readingPoint } = this;
    if (!readingPoint) return null;
    const body = bodyAt(this.editor, readingPoint, this.viewport.scale);
    if (body.kind !== "widget") return null;
    if (!this.isSpaceHeld) {
      const placed = this.editor.layout.placed.get(body.widget.id);
      if (placed && controlsOf(placed).some(({ rect }) => pointInRect(readingPoint, rect))) return null;
    }
    return { id: body.widget.id, point: readingPoint };
  }

  widgetUnder(point: Point): { readonly id: string; readonly point: Point } | null {
    const body = bodyAt(this.editor, point, this.viewport.scale);
    return body.kind === "widget" ? { id: body.widget.id, point } : null;
  }

  clickActionAt(pointer: PointerInput): (() => void) | null {
    const isViewing = !this.editor.getState().isEditing && !this.isSpaceHeld;
    const found = isViewing && controlAt(this.editor, this.toCanvas(pointer), this.viewport.scale);
    if (!found) return null;
    const { widgetId, control } = found;
    return () => {
      if (this.editor.getState().isEditing || this.isSpaceHeld) return;
      const current = controlAt(this.editor, this.toCanvas(this.pointer ?? pointer), this.viewport.scale);
      if (!current || current.widgetId !== widgetId || current.control.label !== control.label) return;
      this.pressControl(current.widgetId, current.control);
    };
  }

  // A click on a chart shows that moment in the whole workspace.
  seekActionAt(pointer: PointerInput): (() => void) | null {
    if (this.editor.getState().isEditing || this.isSpaceHeld) return null;
    const pointed = this.widgetUnder(this.toCanvas(pointer));
    return pointed && this.chartTime.timeAt(pointed.id, pointed.point) !== null ? () => this.chartTime.seek(pointed.id, pointed.point) : null;
  }

  pressControl(widgetId: string, control: Control) {
    if ("send" in control) this.send?.(control.send);
    else if (typeof this.editor.editLocal === "function") this.editor.editLocal(control.change, new Set([widgetId]));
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
    if (!this.pointedWidget) timeline.point(null);
  }

  private updateHover() {
    if (this.drag) return;
    const { pointer, viewport, editor } = this;
    if (!pointer || this.isPanning) {
      this.hover = null;
      this.setCursor(this.isSpaceHeld ? "grab" : pointer && this.clickActionAt(pointer) ? "pointer" : "");
    } else {
      this.hover = pick(editor, this.toCanvas(pointer), viewport.scale, pointer, this.snappingFor(pointer));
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
      if (this.drag) this.drag.hidesPorts = drag.hidesPorts ?? false;
      drag.move(pointer);
      if (!drag.keepsView) this.scrollTowards(pointer);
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

  // While a drag is outside the canvas, the view scrolls after it, faster the further it is.
  private scrollTowards(pointer: PointerInput) {
    const { x, y } = this.toScreen(pointer);
    const beyond = (position: number, length: number) => clamp(position - clamp(position, 0, length), -SCROLL.reach, SCROLL.reach);
    const by = { x: beyond(x, this.size.width), y: beyond(y, this.size.height) };
    if (this.scrolling !== null || (by.x === 0 && by.y === 0)) return;
    const startedAt = performance.now();
    this.scrolling = requestAnimationFrame((now) => {
      this.scrolling = null;
      if (!this.drag || !this.pointer) return;
      const distance = Math.min(50, Math.max(0, now - startedAt)) * SCROLL.pixelsPerMs;
      this.setViewport({ ...this.viewport, x: this.viewport.x - by.x * distance, y: this.viewport.y - by.y * distance });
      this.drag.move(this.pointer);
    });
  }

  private endDrag() {
    if (this.scrolling !== null) cancelAnimationFrame(this.scrolling);
    this.scrolling = null;
    if (!this.drag) return;
    this.drag.stop();
    this.drag = null;
    this.editor.clearPreview();
    this.guides = [];
    this.marquee = this.draft = this.draggedSegment = this.readout = null;
  }

  setSpaceHeld(isHeld: boolean) {
    if (isHeld === this.isSpaceHeld) return;
    this.isSpaceHeld = isHeld;
    this.updateHover();
  }

  private handlePaste(e: ClipboardEvent, confirmPaste: ConfirmPaste) {
    if (e.defaultPrevented || this.isDragging || !acceptsPaste()) return;
    e.preventDefault();
    void this.editor.pasteText(e.clipboardData?.getData("text/plain") ?? null, centerOf(this.visible), { confirmPaste });
  }

  async pasteAt(point: Point) {
    await this.editor.pasteText(await readClipboard(), point, { at: point });
  }

  private handleKey(e: KeyboardEvent) {
    if (e.type === "keydown" && e.key === "Escape" && !e.defaultPrevented && !document.querySelector("[role='dialog']")) {
      this.chartTime.escape();
    }
    if (MODIFIERS.has(e.key)) {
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
