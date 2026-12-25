import {
  SCHEMATIC_STYLE,
  getConnectionStrokeWidth,
  getEndpointT,
  getExistingTapNodes,
  getWidgetDefaultPortT,
  getWidgetPortPoint,
  getWidgetPortRadius,
  hitTestConnection,
  hitTestConnectionSegmentHandle,
  hitTestResizeHandle,
  hitTestSequenceButton,
  hitTestTapNode,
  hitTestToggleButton,
  hitTestWidget,
  isHollowBoxInteriorHit,
  isInteractiveValveWidget,
  isSequenceWidget,
  isToggleWidget,
  resolveHoverTarget,
  sameEndpoint,
  type ConnectionSegmentHandle,
  type Point,
  type ResizeHandleSpec,
  type SchematicConnection,
  type SchematicWidget,
  type TapNode,
  type WidgetConnectionEndpoint,
} from "@/lib/schematic";
import type { SchematicController } from "./controller";

export function getSingleSelectedWidget(ctrl: SchematicController): SchematicWidget | null {
  if (ctrl.selectedIds.size !== 1) return null;
  const id = ctrl.selectedIds.values().next().value;
  return id ? (ctrl.widgets.find((w) => w.id === id) ?? null) : null;
}

export function getSingleSelectedConnection(
  ctrl: SchematicController,
  routes: ReadonlyMap<string, readonly Point[]>,
): { connection: SchematicConnection; points: readonly Point[] } | null {
  if (ctrl.selectedConnectionIds.size !== 1 || ctrl.selectedIds.size !== 0) return null;
  const id = ctrl.selectedConnectionIds.values().next().value;
  const connection = id ? ctrl.connections.find((c) => c.id === id) : undefined;
  const points = connection ? routes.get(connection.id) : undefined;
  return connection && points && points.length >= 2 ? { connection, points } : null;
}

export function hitTestSelectedConnectionEndpoint(
  ctrl: SchematicController,
  world: Point,
  scale: number,
  routes: ReadonlyMap<string, readonly Point[]>,
): { connection: SchematicConnection; end: "from" | "to" } | null {
  const single = getSingleSelectedConnection(ctrl, routes);
  if (!single) return null;
  const fromPt = single.points[0];
  const toPt = single.points[single.points.length - 1];
  const r = SCHEMATIC_STYLE.portHitRadius / scale;
  const dFrom = Math.hypot(world.x - fromPt.x, world.y - fromPt.y);
  const dTo = Math.hypot(world.x - toPt.x, world.y - toPt.y);
  if (dFrom <= r && dFrom <= dTo) return { connection: single.connection, end: "from" };
  if (dTo <= r) return { connection: single.connection, end: "to" };
  return null;
}

export function hitTestSelectedConnectionSegment(
  ctrl: SchematicController,
  world: Point,
  scale: number,
  routes: ReadonlyMap<string, readonly Point[]>,
): { connection: SchematicConnection; handle: ConnectionSegmentHandle; points: readonly Point[] } | null {
  const single = getSingleSelectedConnection(ctrl, routes);
  if (!single) return null;
  const handle = hitTestConnectionSegmentHandle(single.points, world, scale, getConnectionStrokeWidth(single.connection));
  return handle ? { connection: single.connection, handle, points: single.points } : null;
}

export function cornerHandleBeatsPort(
  ctrl: SchematicController,
  selected: SchematicWidget,
  port: WidgetConnectionEndpoint,
  handle: ResizeHandleSpec | null,
  world: Point,
): boolean {
  if (!handle || handle.xSign === 0 || handle.ySign === 0 || port.widgetId !== selected.id) return false;
  const r = ctrl.getWidgetRect(selected);
  const portPt = getWidgetPortPoint(
    r,
    port.side,
    getEndpointT(port, getWidgetDefaultPortT(selected, port.side)),
    getWidgetPortRadius(selected),
  );
  const cx = handle.xSign < 0 ? r.x : r.x + r.width;
  const cy = handle.ySign < 0 ? r.y : r.y + r.height;
  return Math.hypot(world.x - cx, world.y - cy) < Math.hypot(world.x - portPt.x, world.y - portPt.y);
}

/** Unified hollow-box-aware body hit test: connections win over empty hollow asset interiors. */
export function hitTestCanvasBody(
  ctrl: SchematicController,
  world: Point,
  scale: number,
  routes: ReadonlyMap<string, readonly Point[]>,
): { widget: SchematicWidget | null; connection: SchematicConnection | null; isHollowInterior: boolean } {
  const borderTol = SCHEMATIC_STYLE.borderHitTolerance / scale;
  const rawWidget = hitTestWidget(ctrl.hitWidgets(), world, ctrl.getWidgetRect, borderTol);
  const rawConn = hitTestConnection(
    ctrl.connections,
    world,
    (c) => routes.get(c.id) ?? [],
    SCHEMATIC_STYLE.connectionHitTolerance / scale,
  );
  const isHollowInterior =
    rawWidget !== null && isHollowBoxInteriorHit(rawWidget, world, ctrl.getWidgetRect(rawWidget), borderTol);
  const connWins = rawConn !== null && (!rawWidget || isHollowInterior);
  return { widget: connWins ? null : rawWidget, connection: connWins ? rawConn : null, isHollowInterior };
}

export interface CanvasPickResult {
  endpoint: { connection: SchematicConnection; end: "from" | "to" } | null;
  segment: { connection: SchematicConnection; handle: ConnectionSegmentHandle; points: readonly Point[] } | null;
  port: WidgetConnectionEndpoint | null;
  tapNode: TapNode | null;
  resize: { widget: SchematicWidget; handle: ResizeHandleSpec } | null;
  hoveredWidgetId: string | null;
  hoveredConnectionId: string | null;
}

/** Canonical edit-mode pick ladder shared by hover feedback and mousedown dispatch. */
export function pickEditTarget(
  ctrl: SchematicController,
  world: Point,
  scale: number,
  routes: ReadonlyMap<string, readonly Point[]>,
  { shiftKey, altKey }: { shiftKey: boolean; altKey: boolean },
): CanvasPickResult {
  const borderTol = SCHEMATIC_STYLE.borderHitTolerance / scale;
  const portR = SCHEMATIC_STYLE.portHitRadius / scale;

  const endpoint = hitTestSelectedConnectionEndpoint(ctrl, world, scale, routes);
  const rawTapNode = endpoint ? null : hitTestTapNode(getExistingTapNodes(ctrl.connections, routes), world, portR);
  const segment = endpoint || rawTapNode ? null : hitTestSelectedConnectionSegment(ctrl, world, scale, routes);

  const hover = resolveHoverTarget(ctrl.hitWidgets(), world, ctrl.getWidgetRect, {
    selectedWidgetIds: ctrl.selectedIds,
    currentHoveredWidgetId: ctrl.hoveredWidgetId,
    borderTolerance: borderTol,
    portHitRadius: portR,
    connections: ctrl.connections,
  });

  let port = segment ? null : hover.hoveredPort;
  const tapNode = port ? null : rawTapNode;
  let resize: { widget: SchematicWidget; handle: ResizeHandleSpec } | null = null;
  const prioritizeResize = shiftKey || altKey;

  if ((!segment && !tapNode) || prioritizeResize) {
    const selected = getSingleSelectedWidget(ctrl);
    if (selected) {
      const handle = hitTestResizeHandle(ctrl.getWidgetRect(selected), world, scale);
      if (handle && (prioritizeResize || !port || cornerHandleBeatsPort(ctrl, selected, port, handle, world))) {
        resize = { widget: selected, handle };
        port = null;
      }
    }
  }

  let hoveredConnectionId: string | null = null;
  if (!endpoint && !segment && !tapNode && !port && !resize) {
    const hw = hover.hoveredWidgetId ? ctrl.widgets.find((w) => w.id === hover.hoveredWidgetId) : undefined;
    if (!hw || isHollowBoxInteriorHit(hw, world, ctrl.getWidgetRect(hw), borderTol)) {
      hoveredConnectionId =
        hitTestConnection(ctrl.connections, world, (c) => routes.get(c.id) ?? [], SCHEMATIC_STYLE.connectionHitTolerance / scale)?.id ?? null;
    }
  }

  return { endpoint, segment, port, tapNode, resize, hoveredWidgetId: hover.hoveredWidgetId, hoveredConnectionId };
}

export function updateHoverAt(
  ctrl: SchematicController,
  clientX: number,
  clientY: number,
  shiftKey: boolean,
  altKey = false,
) {
  const canvas = ctrl.canvas;
  if (!canvas || ctrl.isDragging() || !ctrl.viewport) return;

  if (!ctrl.isEditing || ctrl.spacePressed) {
    let nextCursor = "";
    if (!ctrl.isEditing && !ctrl.spacePressed) {
      const world = ctrl.clientToWorld(clientX, clientY);
      if (world) {
        const hit = hitTestWidget(
          ctrl.widgets,
          world,
          ctrl.getWidgetRect,
          SCHEMATIC_STYLE.borderHitTolerance / ctrl.viewport.scale,
        );
        if (
          isInteractiveValveWidget(hit) ||
          (isToggleWidget(hit) &&
            hitTestToggleButton(ctrl.getWidgetRect(hit), world, { showLabel: hit.showLabel !== false, size: hit.size }) !== null) ||
          (isSequenceWidget(hit) && hitTestSequenceButton(ctrl.getWidgetRect(hit), world, hit.size) !== null)
        ) {
          nextCursor = "pointer";
        }
      }
    }
    if (canvas.style.cursor !== nextCursor) canvas.style.cursor = nextCursor;
    if (ctrl.clearHover()) ctrl.scheduleDraw();
    return;
  }

  const world = ctrl.clientToWorld(clientX, clientY);
  if (!world) return;
  const scale = ctrl.viewport.scale;
  const pick = pickEditTarget(ctrl, world, scale, ctrl.getAllConnectionRoutes(), { shiftKey, altKey });
  const nextSeg = pick.segment ? { connectionId: pick.segment.connection.id, index: pick.segment.handle.index } : null;

  const sameNullableEp = (a: WidgetConnectionEndpoint | TapNode | null, b: WidgetConnectionEndpoint | TapNode | null) =>
    a === b || (a !== null && b !== null && sameEndpoint(a, b));

  if (
    ctrl.hoveredWidgetId !== pick.hoveredWidgetId ||
    !sameNullableEp(ctrl.hoveredPort, pick.port) ||
    !sameNullableEp(ctrl.hoveredTapNode, pick.tapNode) ||
    ctrl.hoveredConnectionId !== pick.hoveredConnectionId ||
    ctrl.hoveredSegmentHandle?.connectionId !== nextSeg?.connectionId ||
    ctrl.hoveredSegmentHandle?.index !== nextSeg?.index
  ) {
    ctrl.hoveredWidgetId = pick.hoveredWidgetId;
    ctrl.hoveredPort = pick.port;
    ctrl.hoveredTapNode = pick.tapNode;
    ctrl.hoveredConnectionId = pick.hoveredConnectionId;
    ctrl.hoveredSegmentHandle = nextSeg;
    ctrl.scheduleDraw();
  }

  if (shiftKey) {
    if (pick.resize) {
      canvas.style.cursor = pick.resize.handle.cursor;
    } else {
      const hw = pick.hoveredWidgetId ? ctrl.widgets.find((w) => w.id === pick.hoveredWidgetId) : undefined;
      const canDrag =
        hw !== undefined &&
        (!isHollowBoxInteriorHit(hw, world, ctrl.getWidgetRect(hw), SCHEMATIC_STYLE.borderHitTolerance / scale) ||
          ctrl.selectedIds.has(hw.id));
      canvas.style.cursor = canDrag ? "" : "crosshair";
    }
  } else if (pick.endpoint || pick.port || pick.tapNode) {
    canvas.style.cursor = "crosshair";
  } else if (pick.segment) {
    canvas.style.cursor = pick.segment.handle.cursor;
  } else if (pick.resize) {
    canvas.style.cursor = pick.resize.handle.cursor;
  } else if (pick.hoveredConnectionId) {
    canvas.style.cursor = "pointer";
  } else if (canvas.style.cursor) {
    canvas.style.cursor = "";
  }
}
