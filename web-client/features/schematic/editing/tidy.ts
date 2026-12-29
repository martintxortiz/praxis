import { roundTo } from "../../../lib/values.ts";
import { connectionTest, isTap, sameEnd, type Connection, type ConnectionEnd } from "../model/connection.ts";
import { mapChanged, withChanges, type SchematicDocument } from "../model/document.ts";
import { isSameValue } from "../model/fields.ts";
import { LENGTH, SIDES, samePoint, type Point, type Side } from "../model/geometry.ts";
import { anchorOf, axisAlong, defaultPortT, endsOf, placeWidgets, widgetEnd, type Layout, type PlacedWidget } from "../model/ports.ts";
import { HALF_STEP, STEP, toStep } from "../model/steps.ts";
import { anchorAligned, type JunctionAnchors } from "../routing/junctions.ts";
import { definitionOf, rectOf, type Widget } from "../widgets/registry.ts";
import { symbolPreset } from "../widgets/symbol.ts";
import { hasOnePlace } from "./attach.ts";
import { fitToSteps } from "./snapping.ts";

const roundPoint = ({ x, y }: Point): Point => ({ x: toStep(x), y: toStep(y) });

// Gives widgets a size and a place on the grid. Their lines follow, so a line that was straight stays straight.
export function alignToSteps(
  document: SchematicDocument,
  { placed, routes }: Layout,
  ids: ReadonlySet<string>,
): { readonly document: SchematicDocument; readonly anchors: JunctionAnchors } {
  const widgets = mapChanged(document.widgets, (widget) => (ids.has(widget.id) ? alignedWidget(widget) : widget));
  const sides = new Map(
    [...placeWidgets(widgets).values()]
      .filter(({ widget }) => ids.has(widget.id))
      .flatMap((after) => SIDES.map((side) => [`${after.widget.id}:${side}`, alignedEnds(document.connections, placed.get(after.widget.id)!, after, side)])),
  );
  const alignedEnd = (end: ConnectionEnd): ConnectionEnd => {
    const ends = isTap(end) ? undefined : sides.get(`${end.widgetId}:${end.side}`);
    return (!isTap(end) && ends?.get(end.t)) || end;
  };
  const isBetweenAligned = connectionTest(document.connections, (id) => ids.has(id), "every");
  const isAligned = ({ id, from, to }: Connection) => ids.has(id) || (isBetweenAligned(from) && isBetweenAligned(to));
  const connections = mapChanged(document.connections, (connection) => {
    const from = alignedEnd(connection.from);
    const to = alignedEnd(connection.to);
    const waypoints = isAligned(connection) && connection.waypoints ? mapChanged(connection.waypoints, roundWaypoint) : connection.waypoints;
    return sameEnd(from, connection.from) && sameEnd(to, connection.to) && waypoints === connection.waypoints
      ? connection
      : { ...connection, from, to, waypoints };
  });

  const anchors = anchorAligned(document.connections, routes, isAligned, roundPoint);
  return { document: withChanges(document, { ...document, widgets, connections }), anchors };
}

function roundWaypoint(point: Point): Point {
  const rounded = roundPoint(point);
  return samePoint(rounded, point) ? point : rounded;
}

function alignedWidget(widget: Widget): Widget {
  const resized = { ...widget, ...sizeOnSteps(widget) } as Widget;
  const from = anchorOf({ widget, rect: rectOf(widget) });
  const to = anchorOf({ widget: resized, rect: { ...rectOf(resized), x: widget.x, y: widget.y } });
  const next = { ...resized, x: roundTo(widget.x + toStep(from.x) - to.x, 2), y: roundTo(widget.y + toStep(from.y) - to.y, 2) };
  return Object.entries(next).every(([key, value]) => isSameValue(value, widget[key as keyof Widget])) ? widget : next;
}

function sizeOnSteps(widget: Widget): object {
  const definition = definitionOf(widget.kind);
  const rect = rectOf(widget);
  if (widget.kind === "symbol") {
    const size = symbolPreset(widget);
    return size ? (definition.afterEdit?.(widget, widget, { size }) ?? {}) : (definition.fitToSteps?.(widget, rect) ?? {});
  }
  const card = { ...widget, fitsGrid: true };
  const { width, height } = fitToSteps(rect, definition.minSize(card));
  return { ...("fitsGrid" in widget && { fitsGrid: true }), ...(widget.width !== undefined && { width }), ...(widget.height !== undefined && { height }) };
}

// The new end for each place of a line on one side. Lines that were apart stay at least a step apart.
function alignedEnds(connections: readonly Connection[], before: PlacedWidget, after: PlacedWidget, side: Side): ReadonlyMap<number | undefined, ConnectionEnd> {
  const axis = axisAlong(side);
  const { widget, rect } = after;
  const length = rect[LENGTH[axis]];
  const here = endsOf(connections).flatMap((end) => (!isTap(end) && end.widgetId === widget.id && end.side === side ? [end] : []));
  const custom = [...new Set(here.flatMap(({ t }) => t ?? []))].sort((a, b) => a - b);
  if (custom.length === 0) return new Map();
  if (hasOnePlace(widget, length)) return new Map(custom.map((t) => [t, widgetEnd(widget, side, undefined)]));

  const hasDefault = here.some(({ t }) => t === undefined);
  const middle = defaultPortT(widget, side);
  const places: (number | undefined)[] = hasDefault ? [...custom, undefined].sort((a, b) => (a ?? middle) - (b ?? middle)) : custom;
  for (const unit of [STEP, HALF_STEP]) {
    const first = Math.floor(roundTo(rect[axis], 3) / unit) * unit + unit;
    const last = Math.ceil(roundTo(rect[axis] + length, 3) / unit) * unit - unit;
    const positions: number[] = [];
    for (const t of places) {
      const previous = before.rect[axis] + before.rect[LENGTH[axis]] * (t ?? defaultPortT(before.widget, side));
      positions.push(Math.max(first, toStep(previous, unit), (positions.at(-1) ?? -Infinity) + unit));
    }
    for (let i = positions.length - 1; i >= 0; i--) positions[i] = Math.min(positions[i], (positions[i + 1] ?? last + unit) - unit);
    if (positions[0] >= first) return new Map(places.map((t, i) => [t, widgetEnd(widget, side, (positions[i] - rect[axis]) / length)]));
  }
  return new Map();
}
