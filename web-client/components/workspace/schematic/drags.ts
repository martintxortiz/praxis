import {
  SCHEMATIC_STYLE,
  SNAP_THRESHOLD_PX,
  alignDraftCursorAndGuides,
  beginDragSession,
  captureTapAnchors,
  cloneEndpoint,
  collectConnectionAlignPoints,
  commitDragSession,
  computeResizeSnap,
  createConnection,
  findNearestConnectionTapTarget,
  findNearestTapNodeTarget,
  findNearestWidgetPerimeterTarget,
  getEndpointT,
  getExistingTapNodes,
  getWidgetDefaultPortT,
  getWidgetMinSize,
  getWidgetPortPoint,
  getWidgetPortRadius,
  hitTestWidget,
  isAspectLockedWidget,
  isTapEndpoint,
  isValidConnectionTarget,
  measureLiveWidget,
  normalizeRect,
  polylineIntersectsRect,
  rectsIntersect,
  resizeRectFromDrag,
  roundResizedRect,
  sameEndpoint,
  samplePolylineAtT,
  selectConnectionsInMarquee,
  selectInMarquee,
  stepDragSession,
  stepSegmentDrag,
  translateInternalConnectionWaypoints,
  type ConnectionEndpoint,
  type ConnectionSegmentHandle,
  type DragAxisLock,
  type DraftConnection,
  type Point,
  type Rect,
  type ResizeHandleSpec,
  type SchematicConnection,
  type SchematicWidget,
} from "@/lib/schematic";
import { EMPTY_SELECTION, toggleInSet, type SchematicController } from "./controller";

export function startPanDrag(ctrl: SchematicController, startX: number, startY: number) {
  const vp = ctrl.viewport;
  if (!vp) return;
  const { x: ox, y: oy } = vp;
  ctrl.beginDrag("grabbing", (ev) => {
    if (!ctrl.viewport) return;
    ctrl.viewport = { x: ox + (ev.clientX - startX), y: oy + (ev.clientY - startY), scale: ctrl.viewport.scale };
    ctrl.scheduleDraw();
  }, () => {
    if (ctrl.spacePressed && ctrl.canvas) ctrl.canvas.style.cursor = "grab";
  });
}

export function startOperateOrPanDrag(
  ctrl: SchematicController,
  onOperate: () => void,
  startX: number,
  startY: number,
) {
  const vp = ctrl.viewport;
  if (!vp) return;
  const { x: ox, y: oy } = vp;
  let didPan = false;
  ctrl.beginDrag(
    "pointer",
    (ev) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!didPan && Math.hypot(dx, dy) < 4) return;
      didPan = true;
      if (ctrl.canvas) ctrl.canvas.style.cursor = "grabbing";
      if (!ctrl.viewport) return;
      ctrl.viewport = { x: ox + dx, y: oy + dy, scale: ctrl.viewport.scale };
      ctrl.scheduleDraw();
    },
    () => {
      if (!didPan) onOperate();
    },
  );
}

export function startResizeDrag(
  ctrl: SchematicController,
  selected: SchematicWidget,
  origin: Rect,
  handle: ResizeHandleSpec,
  startX: number,
  startY: number,
) {
  const scale = ctrl.viewport?.scale;
  if (!scale) return;
  const visible = ctrl.getVisibleBounds();
  const otherRects = ctrl.widgets.filter((w) => w.id !== selected.id).map(measureLiveWidget).filter((r) => !visible || rectsIntersect(r, visible));
  const minSize = getWidgetMinSize(selected);
  const lockAspect = isAspectLockedWidget(selected);
  ctrl.activeTapAnchors = captureTapAnchors(ctrl.connections, ctrl.getAllConnectionRoutes(), {
    movingWidgetIds: new Set([selected.id]),
  });

  ctrl.beginDrag(
    handle.cursor,
    (ev) => {
      const mirror = ev.altKey, keepAspect = ev.shiftKey || lockAspect;
      const raw = resizeRectFromDrag(origin, handle, (ev.clientX - startX) / scale, (ev.clientY - startY) / scale, { ...minSize, mirror, keepAspect });
      if (ev.ctrlKey || ev.metaKey) {
        ctrl.resizing = { id: selected.id, rect: roundResizedRect(raw, origin, handle, { mirror, keepAspect }) };
        ctrl.guides = [];
      } else {
        const snapped = computeResizeSnap(raw, handle.id, otherRects, { threshold: SNAP_THRESHOLD_PX / scale, ...minSize, mirror, keepAspect, origin });
        ctrl.resizing = { id: selected.id, rect: roundResizedRect(snapped, origin, handle, { mirror, keepAspect }) };
        ctrl.guides = snapped.guides;
      }
      ctrl.scheduleDraw();
    },
    () => { ctrl.clearGuides(); ctrl.commitActiveResize(); },
    {
      initialPoint: { clientX: startX, clientY: startY },
      trackModifiers: true,
      onCancel: () => { ctrl.resizing = null; ctrl.activeTapAnchors = null; ctrl.clearGuides(); ctrl.invalidateRoutes(); ctrl.scheduleDraw(); },
    },
  );
}

export function startWidgetDrag(
  ctrl: SchematicController,
  hit: SchematicWidget,
  startX: number,
  startY: number,
  options: { additive: boolean; deferredShiftToggle: boolean; wasSelected: boolean },
) {
  const scale = ctrl.viewport?.scale;
  if (!scale) return;
  const prevW = new Set(ctrl.selectedIds), prevC = new Set(ctrl.selectedConnectionIds);
  let didDrag = false;
  let leadStart: Point | null = null;
  let lastLead: Point | null = null;
  let stickyAxis: DragAxisLock = null;

  ctrl.beginDrag(
    "grabbing",
    (ev) => {
      const dxPx = ev.clientX - startX, dyPx = ev.clientY - startY, dist = Math.hypot(dxPx, dyPx);
      if (!didDrag) {
        if (options.deferredShiftToggle ? dist < 3 : dist === 0) return;
        didDrag = true;
        ctrl.clearArrowTimer();
        if (options.deferredShiftToggle && !options.wasSelected) {
          ctrl.syncSelection(new Set([...ctrl.selectedIds, hit.id]), { connectionIds: ctrl.selectedConnectionIds, openProperties: true });
        }
        const activeIds = ctrl.selectedIds.has(hit.id) ? ctrl.selectedIds : new Set([hit.id]);
        const initRoutes = ctrl.getAllConnectionRoutes();
        ctrl.activeTapAnchors = captureTapAnchors(ctrl.connections, initRoutes, { movingWidgetIds: activeIds });
        ctrl.dragSession = beginDragSession(
          ctrl.widgets,
          activeIds,
          hit.id,
          measureLiveWidget,
          ctrl.getVisibleBounds(),
          collectConnectionAlignPoints(ctrl.connections, initRoutes, activeIds),
        );
        leadStart = ctrl.dragSession?.startPositions.get(hit.id) ?? null;
      }
      if (!ctrl.dragSession || !leadStart) return;
      if (ev.shiftKey) {
        if (stickyAxis === null && dist >= 6) stickyAxis = Math.abs(dxPx) >= Math.abs(dyPx) ? "x" : "y";
      } else stickyAxis = null;

      const step = stepDragSession(ctrl.dragSession, { x: leadStart.x + dxPx / scale, y: leadStart.y + dyPx / scale }, scale, ev.altKey, {
        lockAxis: ev.shiftKey ? (stickyAxis ?? true) : false,
      });
      if (!step) return;
      ctrl.dragDelta = { dx: step.dx, dy: step.dy };
      ctrl.guides = step.guides;
      lastLead = step.leadPos;
      ctrl.scheduleDraw();
    },
    () => {
      const session = ctrl.dragSession;
      const tapAnchors = ctrl.activeTapAnchors;
      ctrl.dragSession = ctrl.dragDelta = ctrl.activeTapAnchors = null;
      ctrl.clearGuides();
      if (didDrag && session && lastLead) {
        const prev = ctrl.widgets;
        const rounded = { x: Math.round(lastLead.x), y: Math.round(lastLead.y) };
        const res = commitDragSession(prev, session, hit.id, rounded);
        if (res.widgets.some((w, i) => w.x !== prev[i]?.x || w.y !== prev[i]?.y)) {
          const orig = session.startPositions.get(hit.id);
          const dx = orig ? rounded.x - orig.x : 0;
          const dy = orig ? rounded.y - orig.y : 0;
          const translated = translateInternalConnectionWaypoints(ctrl.connections, new Set(res.moved.keys()), dx, dy);
          const nextConns = ctrl.resolveAnchoredConnections(res.widgets, translated, tapAnchors, { dx, dy });
          ctrl.commitDocument({ widgets: res.widgets, connections: nextConns });
          ctrl.syncInspector();
          return;
        }
        ctrl.invalidateRoutes();
        ctrl.scheduleDraw();
        return;
      }
      if (didDrag) ctrl.invalidateRoutes();
      if (!didDrag && options.deferredShiftToggle) {
        const next = toggleInSet(ctrl.selectedIds, hit.id);
        ctrl.syncSelection(next, { connectionIds: ctrl.selectedConnectionIds, openProperties: next.size > 0 || ctrl.selectedConnectionIds.size > 0 });
      } else if (!didDrag && !options.additive && ctrl.selectedIds.size > 1 && ctrl.selectedIds.has(hit.id)) {
        ctrl.syncSelection(new Set([hit.id]), { openProperties: true });
      } else ctrl.scheduleDraw();
    },
    {
      initialPoint: { clientX: startX, clientY: startY },
      trackModifiers: true,
      onCancel: () => {
        ctrl.dragSession = ctrl.dragDelta = ctrl.activeTapAnchors = null;
        ctrl.clearGuides();
        if (options.deferredShiftToggle && !options.wasSelected) ctrl.syncSelection(prevW, { connectionIds: prevC });
        else { ctrl.invalidateRoutes(); ctrl.scheduleDraw(); }
      },
    },
  );
}

export function startMarqueeDrag(
  ctrl: SchematicController,
  startWorld: Point,
  startX: number,
  startY: number,
  routes: ReadonlyMap<string, readonly Point[]>,
  clickTarget: { widget: SchematicWidget | null; connection: SchematicConnection | null },
) {
  const baseW = new Set(ctrl.selectedIds), baseC = new Set(ctrl.selectedConnectionIds);
  let active = !clickTarget.widget && !clickTarget.connection;

  ctrl.beginDrag(
    "crosshair",
    (ev) => {
      if (!active && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 3) return;
      active = true;
      const cur = ctrl.clientToWorld(ev.clientX, ev.clientY);
      if (!cur) return;
      const box = normalizeRect(startWorld, cur);
      ctrl.marquee = box;
      ctrl.selectedIds = selectInMarquee(ctrl.widgets, baseW, box, measureLiveWidget);
      ctrl.selectedConnectionIds = selectConnectionsInMarquee(ctrl.connections, baseC, box, (c) => routes.get(c.id) ?? []);
      ctrl.scheduleDraw();
    },
    () => {
      if (active) {
        ctrl.marquee = null;
        ctrl.syncSelection(ctrl.selectedIds, { connectionIds: ctrl.selectedConnectionIds, openProperties: ctrl.selectedIds.size > 0 || ctrl.selectedConnectionIds.size > 0 });
      } else if (clickTarget.widget) {
        ctrl.syncSelection(new Set([...ctrl.selectedIds, clickTarget.widget.id]), { connectionIds: ctrl.selectedConnectionIds, openProperties: true });
      } else if (clickTarget.connection) {
        const nextC = toggleInSet(ctrl.selectedConnectionIds, clickTarget.connection.id);
        ctrl.syncSelection(ctrl.selectedIds, { connectionIds: nextC, openProperties: ctrl.selectedIds.size > 0 || nextC.size > 0 });
      }
    },
    {
      initialPoint: { clientX: startX, clientY: startY },
      onCancel: () => { ctrl.marquee = null; ctrl.selectedIds = baseW; ctrl.selectedConnectionIds = baseC; ctrl.scheduleDraw(); },
    },
  );
}

export function startConnectionDrag(
  ctrl: SchematicController,
  { mode, anchor, initialCursor, initialClient, connectionId }: {
    mode: DraftConnection["mode"];
    anchor: ConnectionEndpoint;
    initialCursor: Point;
    initialClient?: { clientX: number; clientY: number };
    connectionId?: string;
  },
) {
  if (!ctrl.viewport) return;
  const initRoutes = ctrl.getAllConnectionRoutes();
  const initTaps = getExistingTapNodes(ctrl.connections, initRoutes);
  const visible = ctrl.getVisibleBounds();
  const otherRoutes = [...initRoutes.entries()]
    .filter(([id, pts]) => id !== connectionId && pts.length >= 2 && (!visible || polylineIntersectsRect(pts, visible)))
    .map(([, pts]) => pts);

  const anchorPt = isTapEndpoint(anchor)
    ? (initRoutes.get(anchor.connectionId) ? (samplePolylineAtT(initRoutes.get(anchor.connectionId)!, anchor.t)?.point ?? null) : null)
    : (() => {
        const w = ctrl.widgets.find((item) => item.id === anchor.widgetId);
        return w
          ? getWidgetPortPoint(
              ctrl.getWidgetRect(w),
              anchor.side,
              getEndpointT(anchor, getWidgetDefaultPortT(w, anchor.side)),
              getWidgetPortRadius(w),
            )
          : null;
      })();

  ctrl.draftConnection = { mode, connectionId, anchor, cursor: initialCursor, snapped: null };
  ctrl.scheduleDraw();

  ctrl.beginDrag(
    "crosshair",
    (ev) => {
      if (!ctrl.viewport || !ctrl.draftConnection) return;
      const cur = ctrl.clientToWorld(ev.clientX, ev.clientY);
      if (!cur) return;
      const scale = ctrl.viewport.scale;
      const snapR = SCHEMATIC_STYLE.portSnapRadius / scale;
      const alignTol = ev.altKey ? 0 : SNAP_THRESHOLD_PX / scale;

      const portSnap = findNearestWidgetPerimeterTarget(ctrl.hitWidgets(), cur, ctrl.getWidgetRect, snapR, anchor, ctrl.connections, {
        ignoreConnectionId: connectionId, anchorPoint: anchorPt, alignThresholdWorld: alignTol, centerSnapThresholdWorld: ev.altKey ? 0 : 12 / scale, otherRoutes,
      });
      const tapSnap = findNearestTapNodeTarget(initTaps, cur, snapR, anchor, ctrl.connections, connectionId);
      const tapWins = tapSnap && (!portSnap || Math.hypot(cur.x - tapSnap.point.x, cur.y - tapSnap.point.y) < Math.hypot(cur.x - portSnap.point.x, cur.y - portSnap.point.y));

      let snapped: DraftConnection["snapped"] = tapWins
        ? { kind: "tap", connectionId: tapSnap.connectionId, t: tapSnap.t, point: tapSnap.point }
        : portSnap;
      if (!snapped) {
        const lineTap = findNearestConnectionTapTarget(ctrl.connections, initRoutes, cur, SCHEMATIC_STYLE.tapSnapRadius / scale, {
          anchor, anchorPoint: anchorPt, ignoreConnectionId: connectionId, alignThresholdWorld: alignTol,
        });
        if (lineTap) snapped = { kind: "tap", connectionId: lineTap.connectionId, t: lineTap.t, point: lineTap.point };
      }

      const aligned = alignDraftCursorAndGuides({ anchorPoint: anchorPt, cursor: cur, snappedPoint: snapped?.point ?? null, snapThresholdWorld: SNAP_THRESHOLD_PX / scale, altKey: ev.altKey, otherRoutes });
      const activePort = !tapWins ? portSnap : null;
      ctrl.hoveredWidgetId = activePort ? activePort.widgetId : snapped ? null : (hitTestWidget(ctrl.hitWidgets(), cur, ctrl.getWidgetRect, SCHEMATIC_STYLE.borderHitTolerance / scale)?.id ?? null);
      ctrl.hoveredPort = activePort ? (activePort.t !== undefined ? { widgetId: activePort.widgetId, side: activePort.side, t: activePort.t } : { widgetId: activePort.widgetId, side: activePort.side }) : null;
      ctrl.hoveredTapNode = null;
      ctrl.guides = aligned.guides;
      ctrl.draftConnection = { mode, connectionId, anchor, cursor: aligned.cursor, snapped };
      ctrl.scheduleDraw();
    },
    () => {
      const draft = ctrl.draftConnection;
      ctrl.draftConnection = null;
      ctrl.clearGuides();
      if (draft?.snapped) {
        const ep = cloneEndpoint(draft.snapped);
        if (draft.mode === "create" && isValidConnectionTarget(draft.anchor, ep, ctrl.connections)) {
          const created = createConnection(draft.anchor, ep);
          ctrl.commitConnections([...ctrl.connections, created]);
          ctrl.syncSelection(EMPTY_SELECTION, { connectionIds: new Set([created.id]), openProperties: true });
          return;
        }
        const existing = draft.connectionId ? ctrl.connections.find((c) => c.id === draft.connectionId) : undefined;
        if (existing) {
          const nextFrom = draft.mode === "reconnect-from" ? ep : draft.anchor;
          const nextTo = draft.mode === "reconnect-to" ? ep : draft.anchor;
          if ((!sameEndpoint(existing.from, nextFrom) || !sameEndpoint(existing.to, nextTo)) && isValidConnectionTarget(nextFrom, nextTo, ctrl.connections, existing.id)) {
            const tapAnchors = captureTapAnchors(ctrl.connections, initRoutes, { changedConnectionIds: new Set([existing.id]) });
            const updatedConns = ctrl.connections.map((c) => {
              if (c.id !== existing.id) return c;
              const u: SchematicConnection = { ...c, from: cloneEndpoint(nextFrom), to: cloneEndpoint(nextTo) };
              delete u.waypoints;
              return u;
            });
            ctrl.commitConnections(ctrl.resolveAnchoredConnections(ctrl.widgets, updatedConns, tapAnchors));
            ctrl.syncSelection(EMPTY_SELECTION, { connectionIds: new Set([existing.id]), openProperties: true });
            return;
          }
        }
      }
      ctrl.scheduleDraw();
    },
    {
      initialPoint: initialClient,
      trackModifiers: true,
      onCancel: () => { ctrl.draftConnection = null; ctrl.clearGuides(); ctrl.scheduleDraw(); },
    },
  );
}

export function startSegmentDrag(
  ctrl: SchematicController,
  conn: SchematicConnection,
  handle: ConnectionSegmentHandle,
  origPoints: readonly Point[],
  initialClient?: { clientX: number; clientY: number },
) {
  if (!ctrl.viewport) return;
  const visible = ctrl.getVisibleBounds();
  const obstacleRects = ctrl.widgets.map((w) => ctrl.getWidgetRect(w));
  const extraRects = visible ? obstacleRects.filter((r) => rectsIntersect(r, visible)) : obstacleRects;
  const initRoutes = ctrl.getAllConnectionRoutes();
  const otherRoutes = [...initRoutes.entries()]
    .filter(([id, pts]) => id !== conn.id && pts.length >= 2 && (!visible || polylineIntersectsRect(pts, visible)))
    .map(([, pts]) => pts);

  ctrl.activeTapAnchors = captureTapAnchors(ctrl.connections, initRoutes, {
    changedConnectionIds: new Set([conn.id]),
  });
  ctrl.draggingSegment = { connectionId: conn.id, index: handle.index, waypoints: origPoints.slice(1, -1).map((p) => ({ ...p })) };
  ctrl.scheduleDraw();

  ctrl.beginDrag(
    handle.cursor,
    (ev) => {
      if (!ctrl.viewport || !ctrl.draggingSegment) return;
      const cur = ctrl.clientToWorld(ev.clientX, ev.clientY);
      if (!cur) return;
      const step = stepSegmentDrag(origPoints, handle.index, cur, {
        snapThresholdWorld: SNAP_THRESHOLD_PX / ctrl.viewport.scale, altKey: ev.altKey, extraRects, otherRoutes, obstacleRects,
      });
      ctrl.draggingSegment = { connectionId: conn.id, index: handle.index, waypoints: step.waypoints };
      ctrl.guides = step.guides;
      ctrl.scheduleDraw();
    },
    () => {
      const active = ctrl.draggingSegment;
      const tapAnchors = ctrl.activeTapAnchors;
      ctrl.draggingSegment = null;
      ctrl.activeTapAnchors = null;
      ctrl.clearGuides();
      if (!active) { ctrl.scheduleDraw(); return; }
      const updatedConns = ctrl.connections.map((c) => {
        if (c.id !== active.connectionId) return c;
        const u: SchematicConnection = { ...c };
        if (active.waypoints.length > 0) u.waypoints = active.waypoints.map((p) => ({ ...p }));
        else delete u.waypoints;
        return u;
      });
      ctrl.commitConnections(ctrl.resolveAnchoredConnections(ctrl.widgets, updatedConns, tapAnchors));
    },
    {
      initialPoint: initialClient,
      trackModifiers: true,
      onCancel: () => { ctrl.draggingSegment = null; ctrl.activeTapAnchors = null; ctrl.clearGuides(); ctrl.scheduleDraw(); },
    },
  );
}
