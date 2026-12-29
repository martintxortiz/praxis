import { roundTo } from "../../../lib/values.ts";
import { connectionTest, isTap, reconnected, type ConnectionEnd } from "../model/connection.ts";
import { mapChanged, patchDocument, type ItemPatch, type SchematicDocument, type SchematicItem } from "../model/document.ts";
import {
  LENGTH,
  OUTWARD,
  SIDES,
  boundsOf,
  centerOf,
  pointOn,
  samePoint,
  translate,
  unionRects,
  type Axis,
  type Point,
  type Rect,
  type Side,
} from "../model/geometry.ts";
import { axisAlong, flowOf, placeWidgets, type PlacedWidget } from "../model/ports.ts";
import { STEP, isOnStep } from "../model/steps.ts";
import { rectOf, type Widget } from "../widgets/registry.ts";

interface TurnRule {
  readonly isFlip: boolean;
  readonly point: (offset: Point) => Point;
  readonly rotation: (degrees: number) => number;
}

// A symbol is mirrored first and rotated second, so a flip also reverses its rotation.
const TURNS = {
  flipHorizontal: { isFlip: true, point: ({ x, y }) => ({ x: -x, y }), rotation: (degrees) => -degrees },
  flipVertical: { isFlip: true, point: ({ x, y }) => ({ x, y: -y }), rotation: (degrees) => 180 - degrees },
  clockwise: { isFlip: false, point: ({ x, y }) => ({ x: -y, y: x }), rotation: (degrees) => degrees + 90 },
  counterclockwise: { isFlip: false, point: ({ x, y }) => ({ x: y, y: -x }), rotation: (degrees) => degrees - 90 },
} as const satisfies Record<string, TurnRule>;

export type Turn = keyof typeof TURNS;
export type Alignment = "start" | "center" | "end";

const NOWHERE: Rect = { x: 0, y: 0, width: 0, height: 0 };
const OPPOSITE = { left: "right", center: "center", right: "left" } as const;

export const canTurn = (widgets: readonly Widget[]) => widgets.length > 1 || widgets.some(({ kind }) => kind === "symbol");

// Turns widgets around their common middle. Several widgets turn as one drawing, with their labels and the lines between them.
// A single symbol turns in place, and its lines stay on their sides. `follow` says where a point that moves along ends up.
export function turnWidgets(
  document: SchematicDocument,
  widgets: readonly Widget[],
  turn: Turn,
): { readonly document: SchematicDocument; readonly follow: (point: Point) => Point } {
  const placed = placeWidgets(widgets);
  const isGroup = widgets.length > 1;
  const turnPoint = turnAround([...placed.values()], TURNS[turn]);

  const patched = patchDocument(document, new Set(placed.keys()), (item) => turnedFields(item, turn, isGroup));
  const turnedWidgets = mapChanged(patched.widgets, (widget) => {
    const before = placed.get(widget.id);
    if (!before) return widget;
    const { x, y } = turnPoint(centerOf(before.rect));
    const { width, height } = rectOf(widget);
    return { ...widget, x: roundTo(x - width / 2, 2), y: roundTo(y - height / 2, 2) };
  });
  if (!isGroup) return { document: { ...document, widgets: turnedWidgets }, follow: (point) => point };

  const turnEnd = (end: ConnectionEnd): ConnectionEnd => (isTap(end) || !placed.has(end.widgetId) ? end : { ...end, ...turnedPort(end, turn) });
  const isMoving = connectionTest(document.connections, (id) => placed.has(id), "every");
  const connections = mapChanged(document.connections, (connection) => {
    const from = turnEnd(connection.from),
      to = turnEnd(connection.to);
    if (from === connection.from && to === connection.to && !connection.waypoints) return connection;
    if (isMoving(connection.from) && isMoving(connection.to)) return { ...connection, from, to, waypoints: connection.waypoints?.map(turnPoint) };
    return reconnected(reconnected(connection, "from", from), "to", to);
  });
  return { document: { ...document, widgets: turnedWidgets, connections }, follow: turnPoint };
}

function turnAround(placed: readonly PlacedWidget[], { isFlip, point }: TurnRule): (point: Point) => Point {
  const rects = placed.map(({ rect }) => rect);
  const crossings = placed.map(({ widget, rect }) => ({ x: rect.x + rect.width * flowOf(widget).x, y: rect.y + rect.height * flowOf(widget).y }));
  // Widgets that are on the grid stay on the grid.
  const unit = crossings.every((p) => isOnStep(p.x) && isOnStep(p.y)) ? STEP : 1;
  const outline = centerOf(unionRects(rects) ?? NOWHERE);
  const crossing = centerOf(boundsOf(crossings) ?? NOWHERE);
  // Twice the middle is a whole number of steps. Rounding both signs alike makes a second flip restore the drawing.
  const flipMiddle = (axis: Axis) => {
    const by = (outline[axis] - crossing[axis]) * 2;
    return crossing[axis] + (placed.length > 1 ? (Math.sign(by) * Math.round(Math.abs(by) / unit) * unit) / 2 : 0);
  };
  const { x, y } =
    unit === 1 ? (isFlip ? outline : centerOf(boundsOf(rects.map(centerOf)) ?? NOWHERE)) : isFlip ? { x: flipMiddle("x"), y: flipMiddle("y") } : crossing;
  const down = (position: number) => Math.floor(position / unit) * unit;
  // A rotation swaps the fractions of the middle, so whole positions stay whole and turning back restores the drawing.
  const middle = isFlip ? { x, y } : { x: down(x) + y - down(y), y: down(y) + x - down(x) };
  return (p) => {
    const turned = translate(point({ x: p.x - x, y: p.y - y }), middle);
    return { x: roundTo(turned.x, 2), y: roundTo(turned.y, 2) };
  };
}

function turnedFields(item: SchematicItem, turn: Turn, isGroup: boolean): ItemPatch {
  const { isFlip, rotation } = TURNS[turn];
  return {
    ...(isGroup && "labelPosition" in item && { labelPosition: turnedSide(item.labelPosition, turn) }),
    ...(item.kind === "symbol" && { rotation: rotation(item.rotation), mirror: item.mirror !== isFlip }),
    ...(item.kind === "box" && !isFlip && { width: item.height, height: item.width }),
    ...(item.kind === "label" && turn === "flipHorizontal" && { direction: OPPOSITE[item.direction] }),
  };
}

function turnedSide(side: Side, turn: Turn): Side {
  const out = TURNS[turn].point(OUTWARD[side]);
  return SIDES.find((other) => samePoint(OUTWARD[other], out)) ?? side;
}

// The place on a side counts from the left or the top, so it is counted from the other end when the turn reverses the side.
function turnedPort({ side, t }: { readonly side: Side; readonly t?: number }, turn: Turn): { side: Side; t?: number } {
  const along = TURNS[turn].point(pointOn(axisAlong(side), 1, 0));
  const isReversed = along.x + along.y < 0;
  return { side: turnedSide(side, turn), ...(t !== undefined && { t: isReversed ? roundTo(1 - t, 4) : t }) };
}

// The center of a symbol is where its line passes through, as in snapping, so that the lines between aligned symbols are straight.
export function alignedPositions(
  widgets: readonly Widget[],
  axis: Axis,
  alignment: Alignment,
  round = (middle: number) => middle,
): ReadonlyMap<string, number> {
  const bounds = unionRects(widgets.map(rectOf));
  if (!bounds) return new Map();
  const length = LENGTH[axis];
  const share = (widget: Widget) => (alignment === "start" ? 0 : alignment === "end" ? 1 : flowOf(widget)[axis]);
  const { start, end } = { start: bounds[axis], end: bounds[axis] + bounds[length] };
  const line = { start, center: round((start + end) / 2), end }[alignment];
  return new Map(widgets.map((widget) => [widget.id, line - rectOf(widget)[length] * share(widget)]));
}

// Makes the gaps between the widgets equal. The outer edges of the selection stay where they are, unless the gap is rounded.
export function distributedPositions(widgets: readonly Widget[], axis: Axis, round = (gap: number) => gap): ReadonlyMap<string, number> {
  const length = LENGTH[axis];
  const placed = widgets.map((widget) => ({ id: widget.id, rect: rectOf(widget) }));
  const bounds = unionRects(placed.map(({ rect }) => rect));
  if (!bounds || placed.length < 3) return new Map();
  const taken = placed.reduce((total, { rect }) => total + rect[length], 0);
  const gap = round((bounds[length] - taken) / (placed.length - 1));
  let position = bounds[axis];
  return new Map(
    placed
      .toSorted((a, b) => centerOf(a.rect)[axis] - centerOf(b.rect)[axis])
      .map(({ id, rect }) => {
        const start = position;
        position += rect[length] + gap;
        return [id, start];
      }),
  );
}
