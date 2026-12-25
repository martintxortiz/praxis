import type {
  SchematicInspectorSession,
  SchematicSelectionPatch,
} from "@/components/dashboard/dashboard-provider";
import { updateSchematicComponents } from "@/lib/node-actions";
import {
  ARROW_GUIDE_HIDE_MS,
  PASTE_OFFSET_STEP,
  applyConnectionPropertyPatch,
  applyWidgetPropertyPatch,
  captureTapAnchors,
  cloneConnectionsForPaste,
  cloneWidgetsForPaste,
  cloneWidgetsForPasteAt,
  collectConnectionAlignPoints,
  createClipboardSnapshot,
  createHistory,
  createLatestSaver,
  deleteSchematicSelection,
  getWidgetDefaultPortT,
  getWidgetPortRadius,
  isChannelWidget,
  measureLiveWidget,
  nudgeWidgets,
  pruneOrphanConnections,
  pushHistory,
  reanchorTapConnections,
  redoHistory,
  renderSchematicCanvas,
  reorderItems,
  resetConnectionWaypoints,
  resolveAllConnectionRoutes,
  reverseConnections,
  screenToWorld,
  setWidgetSequenceState,
  setWidgetToggleValue,
  startWindowDrag,
  toggleWidgetValveState,
  translateInternalConnectionWaypoints,
  undoHistory,
  unionRects,
  viewportWorldBounds,
  type AlignmentGuide,
  type DragPointerState,
  type DragSession,
  type DraftConnection,
  type HistoryState,
  type Point,
  type Rect,
  type SchematicClipboard,
  type SchematicConnection,
  type SchematicDocument,
  type SchematicWidget,
  type SequenceState,
  type TapAnchorSpec,
  type TapNode,
  type ToggleSide,
  type Viewport,
  type WidgetConnectionEndpoint,
  type WindowDragOptions,
  type ZOrderOp,
} from "@/lib/schematic";
import { telemetry } from "@/lib/telemetry";

export const EMPTY_SELECTION: ReadonlySet<string> = new Set();
const SAVE_DEBOUNCE_MS = 250;

let sharedClipboard: SchematicClipboard | null = null;
export const getSchematicClipboard = () => sharedClipboard;

export function toggleInSet<T>(source: ReadonlySet<T>, item: T): Set<T> {
  const next = new Set(source);
  if (next.has(item)) next.delete(item);
  else next.add(item);
  return next;
}

export interface SchematicControllerHost {
  workspaceId: string;
  onEnterEditMode: () => void;
  onSetInspector: (session: SchematicInspectorSession | null, options?: { openProperties?: boolean }) => void;
  onSaveError: (error: string | null) => void;
  onNotice?: (message: string | null) => void;
}

export class SchematicController {
  host: SchematicControllerHost;
  container: HTMLDivElement | null = null;
  canvas: HTMLCanvasElement | null = null;

  widgets: SchematicWidget[];
  connections: SchematicConnection[];
  history: HistoryState<SchematicDocument>;

  selectedIds: ReadonlySet<string> = EMPTY_SELECTION;
  selectedConnectionIds: ReadonlySet<string> = EMPTY_SELECTION;
  elevateSelected = true;

  hoveredWidgetId: string | null = null;
  hoveredPort: WidgetConnectionEndpoint | null = null;
  hoveredTapNode: TapNode | null = null;
  hoveredConnectionId: string | null = null;
  hoveredSegmentHandle: { connectionId: string; index: number } | null = null;

  dragSession: DragSession | null = null;
  dragDelta: { dx: number; dy: number } | null = null;
  resizing: { id: string; rect: Rect } | null = null;
  marquee: Rect | null = null;
  draftConnection: DraftConnection | null = null;
  draggingSegment: { connectionId: string; index: number; waypoints: Point[] } | null = null;
  activeTapAnchors: ReadonlyMap<string, TapAnchorSpec> | null = null;
  guides: AlignmentGuide[] = [];

  viewport: Viewport | null = null;
  size = { width: 0, height: 0 };
  origin: { left: number; top: number } | null = null;
  isEditing: boolean;
  spacePressed = false;
  lastPointer: { clientX: number; clientY: number } | null = null;

  private cleanupDrag: (() => void) | null = null;
  private arrowTimer: ReturnType<typeof setTimeout> | null = null;
  private rafId: number | null = null;
  private telemetrySubs = new Map<string, () => void>();
  private saver: ReturnType<typeof createLatestSaver<SchematicDocument>>;

  private routeCache: {
    widgets: readonly SchematicWidget[];
    connections: readonly SchematicConnection[];
    routes: Map<string, Point[]>;
    obstacles: Rect[];
    autoIndices: number[];
  } | null = null;

  constructor(
    initialWidgets: SchematicWidget[],
    initialConnections: SchematicConnection[],
    isEditing: boolean,
    host: SchematicControllerHost,
  ) {
    this.widgets = initialWidgets;
    this.connections = initialConnections;
    this.history = createHistory<SchematicDocument>({ widgets: initialWidgets, connections: initialConnections });
    this.isEditing = isEditing;
    this.host = host;
    this.saver = createLatestSaver<SchematicDocument>(
      (doc) => updateSchematicComponents({ id: this.host.workspaceId, components: doc.widgets, connections: doc.connections }),
      (err) => this.host.onSaveError(err),
    );
  }

  isDragging() {
    return this.cleanupDrag !== null;
  }

  beginDrag(cursor: string, onMove: (e: DragPointerState) => void, onEnd: () => void, options?: WindowDragOptions) {
    this.cleanupDrag?.();
    this.cleanupDrag = startWindowDrag(
      this.canvas,
      cursor,
      onMove,
      () => { this.cleanupDrag = null; onEnd(); },
      options ? { ...options, onCancel: options.onCancel ? () => { this.cleanupDrag = null; options.onCancel!(); } : undefined } : undefined,
    );
  }

  invalidateRoutes() {
    this.routeCache = null;
  }

  getWidgetRect = (w: SchematicWidget): Rect => {
    if (this.resizing?.id === w.id) return this.resizing.rect;
    const base = measureLiveWidget(w);
    const start = this.dragSession && this.dragDelta ? this.dragSession.startPositions.get(w.id) : undefined;
    return start ? { x: start.x + this.dragDelta!.dx, y: start.y + this.dragDelta!.dy, width: base.width, height: base.height } : base;
  };

  getRoutesAndObstacles(): { routes: Map<string, Point[]>; obstacleRects: Rect[] } {
    if (this.connections.length === 0 && !this.draftConnection) return { routes: new Map(), obstacleRects: [] };

    const isInteractive = this.dragDelta !== null || this.resizing !== null || this.draggingSegment !== null;
    const cache = this.routeCache;
    if (!isInteractive && cache && cache.widgets === this.widgets && cache.connections === this.connections) {
      const valid = cache.autoIndices.every((idx) => {
        const prev = cache.obstacles[idx], cur = this.getWidgetRect(this.widgets[idx]);
        return prev && Math.abs(cur.width - prev.width) <= 0.25 && Math.abs(cur.height - prev.height) <= 0.25;
      });
      if (valid) return { routes: cache.routes, obstacleRects: cache.obstacles };
    }

    const byId = new Map<string, SchematicWidget>();
    const rectById = new Map<string, Rect>();
    const obstacleRects = new Array<Rect>(this.widgets.length);
    const autoIndices: number[] = [];
    for (let i = 0; i < this.widgets.length; i++) {
      const w = this.widgets[i], r = this.getWidgetRect(w);
      byId.set(w.id, w);
      rectById.set(w.id, r);
      obstacleRects[i] = r;
      if (isChannelWidget(w) && w.width === undefined) autoIndices.push(i);
    }

    const routes = resolveAllConnectionRoutes(this.connections, (id) => rectById.get(id) ?? null, {
      getWidgetRadius: (id) => getWidgetPortRadius(byId.get(id)),
      getWidgetDefaultT: (id, side) => getWidgetDefaultPortT(byId.get(id), side),
      waypointOverrides: this.draggingSegment ? new Map([[this.draggingSegment.connectionId, this.draggingSegment.waypoints]]) : undefined,
      dragMove: this.dragSession && this.dragDelta ? { movedWidgetIds: new Set(this.dragSession.startPositions.keys()), dx: this.dragDelta.dx, dy: this.dragDelta.dy } : undefined,
      tapAnchors: this.activeTapAnchors ?? undefined,
      obstacleRects,
    });
    if (!isInteractive) this.routeCache = { widgets: this.widgets, connections: this.connections, routes, obstacles: obstacleRects, autoIndices };
    return { routes, obstacleRects };
  }

  getAllConnectionRoutes() {
    return this.getRoutesAndObstacles().routes;
  }

  getVisibleBounds(): Rect | undefined {
    return this.viewport && this.size.width > 0 && this.size.height > 0
      ? viewportWorldBounds(this.viewport, this.size.width, this.size.height)
      : undefined;
  }

  clientToWorld(clientX: number, clientY: number): Point | null {
    return this.container && this.viewport ? screenToWorld(this.viewport, this.container.getBoundingClientRect(), clientX, clientY) : null;
  }

  hitWidgets(): SchematicWidget[] {
    return this.isEditing && !this.spacePressed && this.elevateSelected && this.selectedIds.size > 0
      ? reorderItems(this.widgets, this.selectedIds, "front")
      : this.widgets;
  }

  drawNow = () => {
    this.rafId = null;
    if (!this.canvas || !this.viewport || this.size.width <= 0 || this.size.height <= 0) return;
    const { routes, obstacleRects } = this.getRoutesAndObstacles();
    renderSchematicCanvas(this.canvas, {
      widgets: this.widgets,
      connections: this.connections,
      selectedIds: this.selectedIds,
      selectedConnectionIds: this.selectedConnectionIds,
      hoveredWidgetId: this.hoveredWidgetId,
      hoveredPort: this.hoveredPort,
      hoveredTapNode: this.hoveredTapNode,
      hoveredConnectionId: this.hoveredConnectionId,
      hoveredSegmentHandle: this.hoveredSegmentHandle,
      draggingSegment: this.draggingSegment,
      draftConnection: this.draftConnection,
      guides: this.guides,
      marquee: this.marquee,
      viewport: this.viewport,
      width: this.size.width,
      height: this.size.height,
      isEditing: this.isEditing,
      elevateSelected: this.elevateSelected,
      spacePressed: this.spacePressed,
      dragStartPositions: this.dragSession?.startPositions ?? null,
      dragDelta: this.dragDelta,
      resizing: this.resizing,
      routes,
      obstacleRects,
    });
  };

  scheduleDraw = () => {
    if (this.rafId === null) this.rafId = requestAnimationFrame(this.drawNow);
  };

  syncTelemetry() {
    const needed = new Set<string>();
    for (const w of this.widgets) if (isChannelWidget(w) && w.channel) needed.add(w.channel);
    for (const [ch, unsub] of this.telemetrySubs) {
      if (!needed.has(ch)) { unsub(); this.telemetrySubs.delete(ch); }
    }
    for (const ch of needed) {
      if (!this.telemetrySubs.has(ch)) this.telemetrySubs.set(ch, telemetry.subscribe(ch, this.scheduleDraw));
    }
  }

  clearHover(): boolean {
    if (!this.hoveredWidgetId && !this.hoveredPort && !this.hoveredTapNode && !this.hoveredConnectionId && !this.hoveredSegmentHandle) return false;
    this.hoveredWidgetId = this.hoveredPort = this.hoveredTapNode = this.hoveredConnectionId = this.hoveredSegmentHandle = null;
    return true;
  }

  clearArrowTimer() {
    if (this.arrowTimer !== null) { clearTimeout(this.arrowTimer); this.arrowTimer = null; }
  }

  clearGuides() {
    this.clearArrowTimer();
    if (this.guides.length > 0) { this.guides = []; this.scheduleDraw(); }
  }

  retrySave() {
    this.saver.schedule({ widgets: this.widgets, connections: this.connections });
  }

  private setDocument(next: SchematicDocument) {
    this.widgets = next.widgets;
    this.connections = next.connections;
    this.invalidateRoutes();
    this.scheduleDraw();
  }

  commitDocument(next: SchematicDocument, options?: { group?: string | null; saveDelayMs?: number }) {
    const normalized: SchematicDocument = {
      widgets: next.widgets,
      connections: pruneOrphanConnections(next.connections, next.widgets),
    };
    this.history = pushHistory(this.history, normalized, { group: options?.group ?? null });
    this.setDocument(normalized);
    this.saver.schedule(normalized, options?.saveDelayMs ?? 0);
  }

  commitWidgets(next: SchematicWidget[]) {
    this.commitDocument({ widgets: next, connections: this.connections });
  }

  commitConnections(next: SchematicConnection[]) {
    this.commitDocument({ widgets: this.widgets, connections: next });
  }

  syncInspector(openProperties = false) {
    const selectedWidgets = this.selectedIds.size > 0 ? this.widgets.filter((w) => this.selectedIds.has(w.id)) : [];
    const selectedConnections = this.selectedConnectionIds.size > 0 ? this.connections.filter((c) => this.selectedConnectionIds.has(c.id)) : [];
    const session: SchematicInspectorSession | null =
      selectedWidgets.length > 0 || selectedConnections.length > 0
        ? {
            workspaceId: this.host.workspaceId,
            selectedWidgets,
            selectedConnections,
            onPatch: this.applyPatch,
            onConnectionAction: (op) => this.transformSelectedConnections(op),
          }
        : null;
    this.host.onSetInspector(session, { openProperties });
  }

  syncSelection(ids: ReadonlySet<string>, options?: { connectionIds?: ReadonlySet<string>; openProperties?: boolean; elevate?: boolean }) {
    this.selectedIds = ids;
    this.selectedConnectionIds = options?.connectionIds ?? EMPTY_SELECTION;
    this.elevateSelected = options?.elevate ?? ids.size > 0;
    this.syncInspector(Boolean(options?.openProperties));
    this.scheduleDraw();
  }

  resolveAnchoredConnections(
    nextWidgets: readonly SchematicWidget[],
    nextConnections: readonly SchematicConnection[],
    tapAnchors: ReadonlyMap<string, TapAnchorSpec> | null,
    dragDelta?: { dx: number; dy: number },
  ): SchematicConnection[] {
    if (!tapAnchors || tapAnchors.size === 0 || nextConnections.length === 0) {
      return nextConnections as SchematicConnection[];
    }
    const byId = new Map(nextWidgets.map((w) => [w.id, w]));
    const rectById = new Map<string, Rect>();
    const obstacleRects = new Array<Rect>(nextWidgets.length);
    for (let i = 0; i < nextWidgets.length; i++) {
      const w = nextWidgets[i];
      const r = measureLiveWidget(w);
      rectById.set(w.id, r);
      obstacleRects[i] = r;
    }
    const nextRoutes = resolveAllConnectionRoutes(nextConnections, (id) => rectById.get(id) ?? null, {
      getWidgetRadius: (id) => getWidgetPortRadius(byId.get(id)),
      getWidgetDefaultT: (id, side) => getWidgetDefaultPortT(byId.get(id), side),
      tapAnchors,
      dragMove: dragDelta ? { movedWidgetIds: new Set(), dx: dragDelta.dx, dy: dragDelta.dy } : undefined,
      obstacleRects,
    });
    return reanchorTapConnections(nextConnections, tapAnchors, nextRoutes, dragDelta);
  }

  applyPatch = ({ widgetPatch, connectionPatch }: SchematicSelectionPatch) => {
    const prevRoutes = widgetPatch && this.selectedIds.size > 0 ? this.getAllConnectionRoutes() : null;
    const nextWidgets = widgetPatch && this.selectedIds.size > 0 ? applyWidgetPropertyPatch(this.widgets, this.selectedIds, widgetPatch) : this.widgets;
    let nextConns = connectionPatch && this.selectedConnectionIds.size > 0 ? applyConnectionPropertyPatch(this.connections, this.selectedConnectionIds, connectionPatch) : this.connections;
    if (nextWidgets === this.widgets && nextConns === this.connections) return;
    if (nextWidgets !== this.widgets && prevRoutes) {
      const anchors = captureTapAnchors(nextConns, prevRoutes, { movingWidgetIds: this.selectedIds });
      nextConns = this.resolveAnchoredConnections(nextWidgets, nextConns, anchors);
    }
    const keys = [...Object.keys(widgetPatch ?? {}), ...Object.keys(connectionPatch ?? {})].sort().join(",");
    const group = `patch:${keys}:${[...this.selectedIds, ...this.selectedConnectionIds].sort().join(",")}`;
    this.commitDocument({ widgets: nextWidgets, connections: nextConns }, { group, saveDelayMs: SAVE_DEBOUNCE_MS });
    if (widgetPatch?.channel !== undefined) this.syncTelemetry();
    this.syncInspector();
  };

  toggleInteractiveValve(widgetId: string): boolean {
    const nextWidgets = toggleWidgetValveState(this.widgets, widgetId);
    if (nextWidgets === this.widgets) return false;
    this.commitDocument({ widgets: nextWidgets, connections: this.connections }, { saveDelayMs: SAVE_DEBOUNCE_MS });
    return true;
  }

  setToggleValue(widgetId: string, side: ToggleSide): boolean {
    const nextWidgets = setWidgetToggleValue(this.widgets, widgetId, side);
    if (nextWidgets === this.widgets) return false;
    this.commitDocument({ widgets: nextWidgets, connections: this.connections }, { saveDelayMs: SAVE_DEBOUNCE_MS });
    return true;
  }

  setSequenceState(widgetId: string, state: SequenceState): boolean {
    const nextWidgets = setWidgetSequenceState(this.widgets, widgetId, state);
    if (nextWidgets === this.widgets) return false;
    this.commitDocument({ widgets: nextWidgets, connections: this.connections }, { saveDelayMs: SAVE_DEBOUNCE_MS });
    return true;
  }

  commitActiveResize(): boolean {
    const active = this.resizing;
    const anchors = this.activeTapAnchors;
    this.activeTapAnchors = null;
    if (!active) return false;
    this.resizing = null;
    this.invalidateRoutes();
    let changed = false;
    const next = this.widgets.map((w) => {
      if (w.id !== active.id) return w;
      if (w.x !== active.rect.x || w.y !== active.rect.y || w.width !== active.rect.width || w.height !== active.rect.height) changed = true;
      return { ...w, ...active.rect };
    });
    if (changed) {
      const nextConns = this.resolveAnchoredConnections(next, this.connections, anchors);
      this.commitDocument({ widgets: next, connections: nextConns });
      this.syncInspector();
    } else {
      this.scheduleDraw();
    }
    return changed;
  }

  syncEditMode(isEditing: boolean) {
    this.isEditing = isEditing;
    if (!isEditing) {
      this.draftConnection = this.draggingSegment = this.dragSession = this.dragDelta = this.marquee = this.lastPointer = this.activeTapAnchors = null;
      this.cleanupDrag?.();
      this.cleanupDrag = null;
      this.clearHover();
      this.invalidateRoutes();
      if (!this.commitActiveResize()) this.saver.flush();
      this.syncSelection(EMPTY_SELECTION);
      this.guides = [];
      this.clearArrowTimer();
      if (this.canvas) this.canvas.style.cursor = "";
    }
    this.scheduleDraw();
  }

  enterEditModeImmediate() {
    if (!this.isEditing) { this.isEditing = true; this.host.onEnterEditMode(); }
  }

  // Document editing commands

  copySelected(fromCut = false): boolean {
    const snap = createClipboardSnapshot(this.widgets, this.selectedIds, { fromCut, connections: this.connections });
    if (!snap) return false;
    sharedClipboard = snap;
    return true;
  }

  deleteSelected(): boolean {
    if (this.selectedIds.size === 0 && this.selectedConnectionIds.size === 0) return false;
    const byId = new Map(this.widgets.map((w) => [w.id, w]));
    const result = deleteSchematicSelection(
      this.widgets,
      this.connections,
      this.selectedIds,
      this.selectedConnectionIds,
      {
        routes: this.getAllConnectionRoutes(),
        getWidgetRect: (id) => {
          const w = byId.get(id);
          return w ? this.getWidgetRect(w) : null;
        },
        getWidgetRadius: (id) => getWidgetPortRadius(byId.get(id)),
        getWidgetDefaultT: (id, side) => getWidgetDefaultPortT(byId.get(id), side),
      },
    );
    const changed = result.widgets !== this.widgets || result.connections !== this.connections;
    if (changed) {
      this.clearGuides();
      this.commitDocument({ widgets: result.widgets, connections: result.connections });
      this.syncTelemetry();
    }
    if (result.blockedConnectionIds.length > 0) {
      this.host.onNotice?.(
        "Can’t remove a line while another connection taps into it. Detach or select the branched line too.",
      );
      this.syncSelection(EMPTY_SELECTION, { connectionIds: new Set(result.blockedConnectionIds) });
      return changed;
    }
    this.host.onNotice?.(null);
    this.syncSelection(EMPTY_SELECTION);
    return changed;
  }

  cutSelected(): boolean {
    if (!this.copySelected(true)) return false;
    const byId = new Map(this.widgets.map((w) => [w.id, w]));
    const result = deleteSchematicSelection(
      this.widgets,
      this.connections,
      this.selectedIds,
      EMPTY_SELECTION,
      {
        routes: this.getAllConnectionRoutes(),
        getWidgetRect: (id) => {
          const w = byId.get(id);
          return w ? this.getWidgetRect(w) : null;
        },
        getWidgetRadius: (id) => getWidgetPortRadius(byId.get(id)),
        getWidgetDefaultT: (id, side) => getWidgetDefaultPortT(byId.get(id), side),
      },
    );
    this.clearGuides();
    this.commitDocument({ widgets: result.widgets, connections: result.connections });
    this.syncSelection(EMPTY_SELECTION);
    this.syncTelemetry();
    return true;
  }

  private commitCloned(srcWidgets: readonly SchematicWidget[], srcConns: readonly SchematicConnection[] | undefined, clonedWidgets: SchematicWidget[]) {
    if (clonedWidgets.length === 0) return false;
    const clonedConns = cloneConnectionsForPaste(srcConns, srcWidgets, clonedWidgets);
    this.clearGuides();
    this.commitDocument({ widgets: [...this.widgets, ...clonedWidgets], connections: [...this.connections, ...clonedConns] });
    this.syncSelection(new Set(clonedWidgets.map((w) => w.id)), {
      connectionIds: new Set(clonedConns.map((c) => c.id)),
      openProperties: true,
    });
    this.syncTelemetry();
    return true;
  }

  pasteClipboard(atWorld?: Point): boolean {
    const clip = sharedClipboard;
    if (!clip?.widgets.length) return false;
    const pasted = atWorld
      ? cloneWidgetsForPasteAt(clip.widgets, atWorld, measureLiveWidget, this.widgets)
      : (() => {
          const step = (clip.fromCut ? clip.pasteCount : clip.pasteCount + 1) * PASTE_OFFSET_STEP;
          clip.pasteCount += 1;
          return cloneWidgetsForPaste(clip.widgets, { x: step, y: step });
        })();
    return this.commitCloned(clip.widgets, clip.connections, pasted);
  }

  duplicateSelected(): boolean {
    const snap = createClipboardSnapshot(this.widgets, this.selectedIds, { connections: this.connections });
    return snap ? this.commitCloned(snap.widgets, snap.connections, cloneWidgetsForPaste(snap.widgets, { x: PASTE_OFFSET_STEP, y: PASTE_OFFSET_STEP })) : false;
  }

  transformSelectedConnections(op: "reverse" | "reset") {
    const next = op === "reverse" ? reverseConnections(this.connections, this.selectedConnectionIds) : resetConnectionWaypoints(this.connections, this.selectedConnectionIds);
    if (next === this.connections) return;
    this.commitConnections(next);
    this.syncInspector();
  }

  reorderSelected(op: ZOrderOp) {
    const next = reorderItems(this.widgets, this.selectedIds, op);
    if (next === this.widgets) return;
    this.elevateSelected = false;
    this.clearGuides();
    this.commitWidgets(next);
  }

  applyHistoryStep(direction: "undo" | "redo"): boolean {
    const nextHistory = direction === "redo" ? redoHistory(this.history) : undoHistory(this.history);
    if (!nextHistory) return false;
    const prevW = new Set(this.widgets.map((w) => w.id));
    const prevC = new Set(this.connections.map((c) => c.id));
    const restored = nextHistory.present;
    const restoredW = new Set(restored.widgets.map((w) => w.id));
    const restoredC = new Set(restored.connections.map((c) => c.id));
    const newW = restored.widgets.filter((w) => !prevW.has(w.id)).map((w) => w.id);
    const newC = restored.connections.filter((c) => !prevC.has(c.id)).map((c) => c.id);
    this.history = nextHistory;
    this.clearGuides();
    this.setDocument(restored);
    this.syncSelection(
      newW.length > 0 ? new Set(newW) : new Set([...this.selectedIds].filter((id) => restoredW.has(id))),
      { connectionIds: newC.length > 0 ? new Set(newC) : new Set([...this.selectedConnectionIds].filter((id) => restoredC.has(id))) },
    );
    this.syncTelemetry();
    this.saver.schedule(restored, SAVE_DEBOUNCE_MS);
    return true;
  }

  nudgeSelected(delta: { dx: number; dy: number }) {
    if (this.selectedIds.size === 0) return;
    const prevRoutes = this.getAllConnectionRoutes();
    const tapAnchors = captureTapAnchors(this.connections, prevRoutes, { movingWidgetIds: this.selectedIds });
    const extraPoints = collectConnectionAlignPoints(this.connections, prevRoutes, this.selectedIds);
    const result = nudgeWidgets(this.widgets, this.selectedIds, delta, measureLiveWidget, this.getVisibleBounds(), extraPoints);
    const translated = translateInternalConnectionWaypoints(this.connections, this.selectedIds, delta.dx, delta.dy);
    const nextConns = this.resolveAnchoredConnections(result.widgets, translated, tapAnchors, delta);
    this.commitDocument(
      { widgets: result.widgets, connections: nextConns },
      { group: `nudge:${[...this.selectedIds].sort().join(",")}`, saveDelayMs: SAVE_DEBOUNCE_MS },
    );
    this.syncInspector();
    this.clearArrowTimer();
    this.guides = result.guides;
    if (result.guides.length > 0) {
      this.arrowTimer = setTimeout(() => { this.arrowTimer = null; this.guides = []; this.scheduleDraw(); }, ARROW_GUIDE_HIDE_MS);
    }
  }

  collectDocumentBounds(onlySelected: boolean): Rect | null {
    const rects: Rect[] = [];
    for (const w of this.widgets) if (!onlySelected || this.selectedIds.has(w.id)) rects.push(this.getWidgetRect(w));
    const routes = this.getAllConnectionRoutes();
    for (const c of this.connections) {
      if (onlySelected && !this.selectedConnectionIds.has(c.id)) continue;
      const pts = routes.get(c.id);
      if (!pts?.length) continue;
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const p of pts) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); }
      rects.push({ x: minX, y: minY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) });
    }
    return unionRects(rects);
  }

  applyViewportZoom(next: Viewport | null) {
    if (!next) return;
    this.viewport = next;
    this.clearGuides();
    this.scheduleDraw();
  }

  dispose() {
    this.saver.flush();
    for (const unsub of this.telemetrySubs.values()) unsub();
    this.telemetrySubs.clear();
    if (this.rafId !== null) { cancelAnimationFrame(this.rafId); this.rafId = null; }
    this.cleanupDrag?.();
    this.cleanupDrag = null;
    this.clearArrowTimer();
  }
}
