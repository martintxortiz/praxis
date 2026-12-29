import { clamp, lowestBy } from "../../../lib/values.ts";
import { isTap, type Connection, type ConnectionEnd, type TapEnd, type WidgetEnd } from "../model/connection.ts";
import { mapChanged } from "../model/document.ts";
import {
  LENGTH,
  OUTWARD,
  SIDES,
  axisOf,
  axisOfDirection,
  closestOnLine,
  lineLength,
  otherAxis,
  pointAlongLine,
  pointInRect,
  type Point,
  type Side,
} from "../model/geometry.ts";
import {
  axisAlong,
  defaultPortT,
  endsOf,
  pipeSides,
  portPoint,
  portRadius,
  widgetEnd,
  type PlacedWidget,
  type Placement,
} from "../model/ports.ts";
import { HALF_STEP, STEP, toStep, upToStep, type Snapping } from "../model/steps.ts";
import { SCREEN } from "../model/style.ts";
import { closestT } from "../routing/junctions.ts";
import { isInsideHollowBox } from "../widgets/box.ts";
import { definitionOf, type Widget } from "../widgets/registry.ts";
import { routeStops } from "./snapping.ts";

export interface NearbySide {
  readonly placed: PlacedWidget;
  readonly side: Side;
  // How far the pointer is outside the widget. It is negative inside.
  readonly beyond: number;
}

export interface Surroundings {
  readonly connections: readonly Connection[];
  readonly otherRoutes: readonly (readonly Point[])[];
  readonly scale: number;
  readonly snapping: Snapping;
}

interface LineBeingDrawn {
  readonly anchorPoint: Point;
  readonly edited?: { readonly id: string; readonly end: "from" | "to" };
}

// Up to this length, a side of a symbol has one place for a pipe.
const ONE_PLACE_LENGTH = 80;

export const hasOnePlace = (widget: Widget, length: number) => Boolean(definitionOf(widget.kind).locksAspect) && length <= ONE_PLACE_LENGTH;

export const isInsideHollow = ({ widget, rect }: PlacedWidget, point: Point, scale: number) =>
  widget.kind === "box" && isInsideHollowBox(widget, rect, point, SCREEN.hitTolerance / scale);

export function beyondSide({ rect }: PlacedWidget, side: Side, point: Point): number {
  const out = OUTWARD[side];
  const axis = axisOfDirection(out);
  return out[axis] < 0 ? rect[axis] - point[axis] : point[axis] - rect[axis] - rect[LENGTH[axis]];
}

function sidesNear(placed: PlacedWidget, pointer: Point, scale: number, reach: number): NearbySide[] {
  const { widget, rect } = placed;
  const withDepth = pipeSides(widget);
  // A symbol has few places for pipes, so they are easier to hit. The middle is left for moving the widget.
  const depth = (definitionOf(widget.kind).locksAspect ? SCREEN.portHit : SCREEN.sideDepth) / scale;
  return SIDES.flatMap((side) => {
    const axis = axisAlong(side);
    const length = rect[LENGTH[axis]];
    const beside = Math.max(rect[axis] - pointer[axis], pointer[axis] - rect[axis] - length);
    if (length <= 2 || beside > Math.max(0, SCREEN.portHit / scale - length / 2)) return [];
    const beyond = beyondSide(placed, side, pointer);
    const inside = withDepth.includes(side) ? Math.min(depth, rect[LENGTH[otherAxis(axis)]] / 4) : 0;
    return beyond <= reach && beyond >= -inside ? [{ placed, side, beyond }] : [];
  });
}

// The sides at the pointer, the closest first. The widgets come in the order they are drawn. The one under the pointer hides the others.
export function sidesAt(widgets: readonly PlacedWidget[], pointer: Point, scale: number, reach: number) {
  const under = widgets.findLast((placed) => pointInRect(pointer, placed.rect) && !isInsideHollow(placed, pointer, scale));
  const sides = (under ? [under] : widgets.toReversed()).flatMap((placed) => sidesNear(placed, pointer, scale, reach));
  return { under, sides: sides.sort((a, b) => Math.abs(a.beyond) - Math.abs(b.beyond)) };
}

const stepMargin = (length: number) => Math.min(STEP, length / 4);

// The place on a side where a line attaches when the pointer is there. It is the same for the start and the end of a line.
export function placeOnSide(
  placed: PlacedWidget,
  side: Side,
  pointer: Point,
  { connections, otherRoutes, scale, snapping }: Surroundings,
  line?: LineBeingDrawn,
): { readonly end: WidgetEnd; readonly point: Point } {
  const { widget, rect } = placed;
  const axis = axisAlong(side);
  const start = rect[axis],
    length = rect[LENGTH[axis]];
  const middle = start + length * defaultPortT(widget, side);
  const straight = line ? [line.anchorPoint[axis]] : [];
  const usedPorts = () =>
    connections.flatMap(({ id, from, to }) =>
      [from, to].flatMap((end, i) => {
        const isMoved = line?.edited?.id === id && line.edited.end === (i === 0 ? "from" : "to");
        const isHere = !isTap(end) && end.widgetId === widget.id && end.side === side;
        return isHere && !isMoved ? [end.t === undefined ? middle : start + length * end.t] : [];
      }),
    );
  const corner = Math.min(portRadius(widget), rect.width / 2, rect.height / 2) * (1 - Math.SQRT1_2);
  const margin = Math.max(corner, snapping === "steps" ? stepMargin(length) : Math.min(4, length / 10));
  const first = start + Math.min(margin, length * 0.49),
    last = start + length - Math.min(margin, length * 0.49);

  const pointed = clamp(pointer[axis], first, last);
  const closest = (positions: readonly number[], reach = Infinity) =>
    lowestBy(
      positions.filter((position) => position >= first - 1e-6 && position <= last + 1e-6),
      (position) => Math.abs(position - pointed),
      reach,
    );
  const middleReach = Math.min(SCREEN.centerSnap / scale, length / 4);

  const onStep = () => {
    if (hasOnePlace(widget, length)) return middle;
    const used = usedPorts();
    const isFree = (position: number, gap: number) => used.every((other) => Math.abs(other - position) >= gap - 1e-6);
    const gridLines = (step: number) => {
      const list: number[] = [];
      for (let position = upToStep(first, step); position <= last; position += step) list.push(position);
      return list;
    };
    const primary = gridLines(STEP).filter((position) => isFree(position, STEP));
    const free = primary.length > 0 ? primary : gridLines(HALF_STEP).filter((position) => isFree(position, HALF_STEP));
    return (
      closest(straight, SCREEN.sideSnap / scale) ??
      closest(isFree(middle, HALF_STEP) ? [middle] : [], middleReach) ??
      // Close to another line, both lines share its place.
      closest([...used, ...free]) ??
      middle
    );
  };
  const onGuide = () => {
    const reach = SCREEN.alignSnap / scale;
    const lines = routeStops(otherRoutes, axis).map((stop) => stop.position);
    return closest(straight, reach) ?? closest(usedPorts(), reach) ?? closest(lines, reach) ?? closest([middle], middleReach) ?? pointed;
  };
  const position = snapping === "steps" ? onStep() : snapping === "guides" ? onGuide() : pointed;
  const end = widgetEnd(widget, side, length > 0 ? (position - start) / length : undefined);
  return { end, point: portPoint(placed, end) };
}

// The place on a line where another line branches from it when the pointer is there.
export function placeOnLine(
  connectionId: string,
  route: readonly Point[],
  pointer: Point,
  { scale, snapping }: Pick<Surroundings, "scale" | "snapping">,
  anchorPoint?: Point,
): { readonly end: TapEnd; readonly point: Point } | null {
  const closest = closestOnLine(route, pointer);
  if (!closest || lineLength(route) <= 4) return null;
  const { a, b, point } = closest;
  const axis = axisOf(a, b);
  const isOnSegment = (position: number) => position >= Math.min(a[axis], b[axis]) && position <= Math.max(a[axis], b[axis]);
  const reach = snapping === "off" ? 0 : (snapping === "steps" ? SCREEN.sideSnap : SCREEN.alignSnap) / scale;
  const straight = anchorPoint && isOnSegment(anchorPoint[axis]) && Math.abs(point[axis] - anchorPoint[axis]) <= reach ? anchorPoint[axis] : undefined;
  const step = snapping === "steps" && isOnSegment(toStep(point[axis])) ? toStep(point[axis]) : undefined;
  const t = closestT(route, { ...point, [axis]: straight ?? step ?? point[axis] });
  const place = pointAlongLine(route, t);
  return place && { end: { connectionId, t }, point: place.point };
}

// Lines keep their place when a widget changes its size, so that they stay straight.
// When a side gets too short for its lines, they are spread over it as before. A symbol scales its drawing, so its lines move along.
export function keepEnds(connections: readonly Connection[], before: Placement, after: Placement): readonly Connection[] {
  const kept = (end: ConnectionEnd): ConnectionEnd => {
    if (isTap(end) || end.t === undefined) return end;
    const { widgetId, side } = end;
    const from = before.get(widgetId)?.rect,
      to = after.get(widgetId);
    const axis = axisAlong(side);
    const length = LENGTH[axis];
    if (!from || !to || from[length] === to.rect[length] || definitionOf(to.widget.kind).locksAspect) return end;
    const newT = (t: number) => (from[axis] + from[length] * t - to.rect[axis]) / to.rect[length];
    const margin = stepMargin(to.rect[length]) / to.rect[length] - 1e-6;
    const others = endsOf(connections).flatMap((other) => (!isTap(other) && other.widgetId === widgetId && other.side === side ? (other.t ?? []) : []));
    return others.every((t) => newT(t) >= margin && newT(t) <= 1 - margin) ? widgetEnd(to.widget, side, newT(end.t)) : end;
  };
  return mapChanged(connections, (connection) => {
    const from = kept(connection.from),
      to = kept(connection.to);
    return from === connection.from && to === connection.to ? connection : { ...connection, from, to };
  });
}
