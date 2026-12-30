import {
  positionToDirection,
  type AddPanelPositionOptions,
  type DockviewApi,
  type DockviewDidDropEvent,
  type DockviewGroupPanel,
} from "dockview";
import { showToast } from "@/components/ui/toast";
import { channelDrag, type DraggedChannel } from "@/features/channels/drag";
import { assetDrag, createAsset, type DraggedAsset } from "@/features/schematic/assets";
import { ChannelWatch } from "@/features/schematic/canvas/channel-watch";
import { titleOf } from "@/features/schematic/canvas/canvas-contents";
import { CLICK_TOLERANCE, screenDistance, trackDrag } from "@/features/schematic/canvas/drag";
import type { Control } from "@/features/schematic/canvas/pick";
import { acceptsPaste, editorShortcut } from "@/features/schematic/canvas/shortcuts";
import { readClipboard } from "@/features/schematic/editing/blueprint";
import type { SchematicEditor } from "@/features/schematic/editing/editor";
import { wheelZoomFactor } from "@/features/schematic/editing/viewport";
import type { EditorView } from "@/features/schematic/editor-view";
import { createWidget, type GridLayout } from "@/features/schematic/model/document";
import type { Point, Rect } from "@/features/schematic/model/geometry";
import { loadFont } from "@/features/schematic/model/text";
import type { CommandRequest } from "@/features/schematic/widgets/command";
import { defaultTitle, MAX_CURVES, withChannels, withNewCurve } from "@/features/schematic/widgets/chart";
import { ChartTime, isZoomable } from "@/features/schematic/widgets/chart-time";
import type { Widget } from "@/features/schematic/widgets/registry";
import { clock } from "@/features/timeline/clock";
import { timeline } from "@/features/timeline/timeline";
import { subscribeTheme } from "@/lib/theme";
import { lowestBy } from "@/lib/values";
import { TileCanvas } from "./tile-canvas";

const TILE = "tile";
const ORIGIN: Point = { x: 0, y: 0 };
const SAVE_DELAY_MS = 250;

const releaseGrips = (element: Element) => element.closest("[data-tiles]")?.setAttribute("data-dragging", "");

type Ask = (confirm: () => void, channels?: readonly DraggedChannel[]) => void;

export const tileTitle = (widget: Widget) => widget.label || (widget.kind === "chart" ? defaultTitle(widget.curves) : titleOf(widget));

export class GridView implements EditorView {
  readonly editor: SchematicEditor;
  send?: (request: CommandRequest) => void;
  private api: DockviewApi | null = null;
  private readonly tiles = new Map<string, TileCanvas>();
  private readonly channels = new ChannelWatch(() => this.redraw());
  private readonly chartTime = new ChartTime(
    () => this.redraw(),
    timeline,
    () => this.watchChannels(),
  );
  private pointed: { readonly id: string; readonly point: Point } | null = null;
  private hasDragged = false;
  private shown: GridLayout | undefined;
  private isRearranged = false;
  private place: AddPanelPositionOptions | undefined;
  private frame: number | null = null;

  constructor(editor: SchematicEditor) {
    this.editor = editor;
  }

  mount(api: DockviewApi, element: HTMLElement, ask: Ask): () => void {
    this.api = api;
    api.onDidMutateLayout(({ origin }) => {
      if (origin === "user") this.store("own step");
      else this.isRearranged = true;
    });
    api.onWillDragPanel(({ nativeEvent: { target, type } }) => {
      if (type !== "dragstart" && target instanceof Element) releaseGrips(target);
    });
    api.onWillDrop((event) => {
      const dragged = event.getData()?.panelId;
      const target = event.group?.activePanel?.id;
      if (event.position !== "center" || !dragged || !target) return;
      event.preventDefault();
      this.swap(dragged, target);
    });
    api.onUnhandledDragOver((event) => {
      const transfer = event.nativeEvent instanceof DragEvent ? event.nativeEvent.dataTransfer : null;
      if (transfer && (assetDrag.isIn(transfer) || channelDrag.isIn(transfer))) event.accept();
    });
    api.onDidDrop((event) => this.drop(event, ask));
    this.load();

    const listening = new AbortController();
    const { signal } = listening;
    element.addEventListener("pointerdown", (e) => this.watchResize(e), { capture: true, signal });
    element.addEventListener("dragenter", () => releaseGrips(element), { capture: true, signal });
    const restoreGrips = () => element.removeAttribute("data-dragging");
    for (const type of ["drop", "dragend", "pointerup"]) window.addEventListener(type, restoreGrips, { capture: true, signal });
    window.addEventListener("keydown", (e) => this.handleKey(e), { signal });
    const keepFromDockview = (e: KeyboardEvent) => {
      if (!["Delete", "Backspace"].includes(e.key) || !(e.target instanceof Element && e.target.closest(".dv-tab"))) return;
      e.stopPropagation();
      this.handleKey(e);
    };
    element.addEventListener("keydown", keepFromDockview, { capture: true, signal });
    window.addEventListener("paste", (e) => this.handlePaste(e, ask), { signal });
    const stopWatchingEditor = this.editor.subscribe(this.sync);
    const stopWatchingTheme = subscribeTheme(() => this.redraw());
    const stopWatchingClock = clock.subscribe(() => this.redraw());
    this.sync();
    void loadFont().then(() => {
      if (!signal.aborted) this.redraw();
    });
    return () => {
      listening.abort();
      stopWatchingEditor();
      stopWatchingTheme();
      stopWatchingClock();
      this.chartTime.reset();
      this.chartTime.leave();
      this.channels.stop();
      if (this.frame !== null) cancelAnimationFrame(this.frame);
      this.frame = null;
      this.api = null;
      this.editor.flush();
    };
  }

  private load() {
    const { api } = this;
    if (!api) return;
    const { widgets, layout } = this.editor.getState().document;
    const panels = Object.fromEntries(widgets.map(({ id }) => [id, { id, contentComponent: TILE }]));
    try {
      if (layout) api.fromJSON({ grid: layout, panels }, { reuseExistingPanels: true });
      else api.clear();
    } catch {
      api.clear();
    }
    for (const group of api.groups) if (group.panels.length === 0) api.removeGroup(group);
    for (const group of api.groups) for (const panel of group.panels.slice(1)) panel.api.moveTo({ group, position: "right" });
    this.shown = layout;
    this.isRearranged = false;
  }

  private readonly sync = () => {
    const { api } = this;
    if (!api) return;
    const { document, isEditing } = this.editor.getState();
    const { widgets, layout } = document;
    // In edit mode the charts look as they are saved.
    if (isEditing) this.chartTime.reset();
    if (layout !== this.shown) this.load();
    const ids = new Set(widgets.map(({ id }) => id));
    for (const panel of api.panels) if (!ids.has(panel.id)) api.removePanel(panel);
    for (const widget of widgets) {
      const panel = api.getPanel(widget.id) ?? this.addTile(api, widget.id);
      if (panel.title !== tileTitle(widget)) panel.api.setTitle(tileTitle(widget));
    }
    this.watchChannels();
    this.redraw();
    if (this.isRearranged && isEditing) this.store("same step");
  };

  private watchChannels() {
    this.channels.update(this.editor.getState().document.widgets, this.chartTime.liveRanges);
  }

  private addTile(api: DockviewApi, id: string) {
    const { place } = this;
    this.place = undefined;
    return api.addPanel({ id, component: TILE, position: place ?? besideLargest(api) });
  }

  private store(step: "own step" | "same step") {
    if (!this.api) return;
    const layout = this.api.toJSON().grid;
    const document = { ...this.editor.getState().document, layout };
    this.shown = layout;
    this.isRearranged = false;
    if (step === "own step") this.editor.commit(document, { saveDelay: SAVE_DELAY_MS });
    else this.editor.amend(document);
  }

  private swap(a: string, b: string) {
    if (!this.api || a === b) return;
    const layout = JSON.parse(JSON.stringify(this.api.toJSON().grid), (_, value: unknown) =>
      value === a ? b : value === b ? a : value,
    ) as GridLayout;
    this.editor.commit({ ...this.editor.getState().document, layout }, { saveDelay: SAVE_DELAY_MS });
  }

  private watchResize({ target }: PointerEvent) {
    if (!(target instanceof Element && target.closest(".dv-sash"))) return;
    releaseGrips(target);
    const sizes = () => JSON.stringify(this.api?.toJSON().grid.root);
    const before = sizes();
    const finished = new AbortController();
    const finish = () => {
      finished.abort();
      if (sizes() !== before) this.store("own step");
    };
    for (const type of ["pointerup", "pointercancel"]) window.addEventListener(type, finish, { signal: finished.signal });
  }

  private add(widgets: readonly Widget[], place?: AddPanelPositionOptions) {
    this.editor.setEditing(true);
    this.place = place;
    this.editor.add({ widgets, connections: [] });
    this.place = undefined;
  }

  addAsset(asset: DraggedAsset, place?: AddPanelPositionOptions) {
    const widget = createAsset(asset, ORIGIN);
    if (widget) this.add([widget], place);
  }

  private drop({ nativeEvent, position, group }: DockviewDidDropEvent, ask: Ask) {
    const transfer = nativeEvent instanceof DragEvent ? nativeEvent.dataTransfer : null;
    if (!transfer) return;
    const direction = positionToDirection(position);
    const placeOf = (): AddPanelPositionOptions | undefined => {
      if (group && this.api?.getGroup(group.id)) return direction === "within" ? beside(group) : { referenceGroup: group.id, direction };
      return direction === "within" ? undefined : { direction };
    };
    const asset = assetDrag.read(transfer);
    if (asset) return this.addAsset(asset, placeOf());
    const channels = channelDrag.read(transfer);
    if (!channels) return;
    const targetId = position === "center" ? group?.activePanel?.id : undefined;
    const add = () => this.addChannels(channels, targetId, placeOf());
    if (this.editor.getState().isEditing) add();
    else ask(add, channels);
  }

  private addChannels(channels: readonly DraggedChannel[], targetId: string | undefined, place: AddPanelPositionOptions | undefined) {
    const { editor } = this;
    const target = editor.getState().document.widgets.find(({ id }) => id === targetId);
    const chart = target?.kind === "chart" ? target : null;
    const curves = withChannels(chart?.curves ?? withNewCurve([]), channels);
    if (chart) {
      editor.setEditing(true);
      editor.edit({ curves }, new Set([chart.id]));
      editor.select(new Set([chart.id]), { openProperties: true });
    } else {
      this.add([createWidget("chart", ORIGIN, { curves })], place);
    }
    const left = channels.filter(({ key }) => !curves.some(({ channel }) => channel === key)).length;
    if (left > 0)
      showToast({
        type: "warning",
        text: `A chart has at most ${MAX_CURVES} curves, so ${left} of the channels ${left === 1 ? "was" : "were"} left out.`,
      });
  }

  mountTile(id: string, canvas: HTMLCanvasElement): () => void {
    const tile = new TileCanvas(canvas, () => this.drawTile(id));
    const onWheel = (e: WheelEvent) => this.wheel(id, e);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    this.tiles.set(id, tile);
    return () => {
      canvas.removeEventListener("wheel", onWheel);
      tile.stop();
      if (this.tiles.get(id) === tile) this.tiles.delete(id);
      if (this.pointed?.id === id) this.pointed = null;
    };
  }

  refresh() {
    this.redraw();
  }

  private readonly redraw = () => {
    this.frame ??= requestAnimationFrame(() => {
      this.frame = null;
      this.chartTime.startFrame(this.editor.getState().isEditing ? null : this.pointed);
      for (const id of this.tiles.keys()) this.drawTile(id);
    });
  };

  private widget = (id: string) => this.editor.getState().document.widgets.find((widget) => widget.id === id);

  private drawTile(id: string) {
    const widget = this.widget(id);
    if (widget) this.tiles.get(id)?.draw(widget, this.editor.getState().isEditing, this.chartTime);
  }

  movePointer(id: string, pointer: Point | null) {
    const tile = this.tiles.get(id);
    const widget = this.widget(id);
    if (!tile || !widget) return;
    tile.pointer = pointer;
    const isPressable = pointer !== null && !this.editor.getState().isEditing && tile.controlAt(widget, pointer) !== undefined;
    this.pointed = pointer && !isPressable ? { id, point: pointer } : null;
    tile.canvas.style.cursor = isPressable ? "pointer" : "";
    this.redraw();
  }

  private isFixedChart(id: string) {
    const widget = this.widget(id);
    return widget?.kind === "chart" && widget.timeWindow === "fixed";
  }

  startDrag(id: string, start: MouseEvent) {
    this.hasDragged = false;
    this.movePointer(id, { x: start.offsetX, y: start.offsetY });
    if (start.button !== 0 || this.pointed?.id !== id || this.editor.getState().isEditing) return;
    const { chartTime } = this;
    const { point } = this.pointed;
    chartTime.stopMeasuring();
    const measure = start.shiftKey ? chartTime.measure(id, point) : null;
    const drag = measure ? { move: measure, cancel: () => chartTime.stopMeasuring() } : chartTime.drag(id, point, this.isFixedChart(id));
    if (!drag) return;
    const stop = trackDrag(start, {
      move: (pointer) => {
        this.hasDragged ||= screenDistance(start, pointer) > CLICK_TOLERANCE;
        if (this.hasDragged) drag.move(point.x + pointer.clientX - start.clientX);
      },
      drop: () => stop(),
      cancel: () => {
        stop();
        if (this.hasDragged) drag.cancel();
      },
    });
  }

  wheel(id: string, e: WheelEvent) {
    const widget = this.widget(id);
    if (this.editor.getState().isEditing || widget?.kind !== "chart" || !isZoomable(widget)) return;
    e.preventDefault();
    this.chartTime.zoom(id, { x: e.offsetX, y: e.offsetY }, wheelZoomFactor(e));
  }

  click(id: string, point: Point) {
    if (!this.hasDragged) this.press(id, point);
  }

  doubleClick() {
    if (this.pointed) this.chartTime.reset();
  }

  pressControl(id: string, control: Control) {
    if (this.editor.getState().isEditing) return;
    if ("send" in control) this.send?.(control.send);
    else this.editor.edit(control.change, new Set([id]));
  }

  private press(id: string, point: Point) {
    const widget = this.widget(id);
    if (!widget || this.editor.getState().isEditing) return;
    const control = this.tiles.get(id)?.controlAt(widget, point);
    if (control) this.pressControl(id, control);
    else if (this.isFixedChart(id)) this.chartTime.seek(id, point);
  }

  controlsOf(widget: Widget) {
    return this.tiles.get(widget.id)?.controlsOf(widget) ?? [];
  }

  showFocus(id: string, rect: Rect | null) {
    const tile = this.tiles.get(id);
    if (!tile) return;
    tile.focused = rect;
    this.redraw();
  }

  private handleKey(e: KeyboardEvent) {
    if (e.key === "Escape") this.chartTime.stopMeasuring();
    const action = editorShortcut(this.editor, e);
    if (!action) return;
    e.preventDefault();
    action();
  }

  private handlePaste(e: ClipboardEvent, ask: Ask) {
    if (e.defaultPrevented || !acceptsPaste()) return;
    e.preventDefault();
    void this.editor.pasteText(e.clipboardData?.getData("text/plain") ?? null, ORIGIN, { confirmPaste: (paste) => ask(() => void paste()) });
  }

  async paste() {
    await this.editor.pasteText(await readClipboard(), ORIGIN);
  }
}

const beside = ({ id, width, height }: Pick<DockviewGroupPanel, "id" | "width" | "height">): AddPanelPositionOptions => ({
  referenceGroup: id,
  direction: width >= height ? "right" : "below",
});

function besideLargest(api: DockviewApi): AddPanelPositionOptions | undefined {
  const largest = lowestBy(api.groups, ({ width, height }) => -width * height);
  return largest && beside(largest);
}
