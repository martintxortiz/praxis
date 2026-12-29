import { roundTo } from "../../../lib/values.ts";
import { connectionTest, isTap, type Connection } from "../model/connection.ts";
import { moveWidgets, type SchematicDocument } from "../model/document.ts";
import { axisOf, otherAxis, rectsIntersect, translate, unionRects, type Axis, type Point, type Rect } from "../model/geometry.ts";
import { anchorOf, flowOf, placeWidgets, type Layout, type Routes } from "../model/ports.ts";
import { STEP, toStep } from "../model/steps.ts";
import { snapMove, type Pipe, type SnapRect } from "./snapping.ts";

export interface MovePlan {
  // The point that lands on the grid.
  readonly anchor: Point;
  readonly moving: SnapRect;
  readonly others: readonly SnapRect[];
  readonly points: readonly Point[];
  readonly pipes: readonly Pipe[];
}

const CENTER = { x: 0.5, y: 0.5 };
const HALF_STEP = { x: STEP / 2, y: STEP / 2 };

export const snapRects = ({ placed }: Layout, visible: Rect, exceptIds: ReadonlySet<string>): SnapRect[] =>
  [...placed.values()]
    .filter(({ widget, rect }) => !exceptIds.has(widget.id) && rectsIntersect(rect, visible))
    .map(({ widget, rect }) => ({ rect, flow: flowOf(widget) }));

export function planMove(
  layout: Layout,
  connections: readonly Connection[],
  ids: ReadonlySet<string>,
  visible: Rect,
  heldId?: string,
): MovePlan | null {
  const moving = [...layout.placed.values()].filter(({ widget }) => ids.has(widget.id));
  const bounds = unionRects(moving.map(({ rect }) => rect));
  if (!bounds) return null;
  return {
    anchor: anchorOf(moving.find(({ widget }) => widget.id === heldId) ?? moving[0]),
    moving: { rect: bounds, flow: moving.length === 1 ? flowOf(moving[0].widget) : CENTER },
    others: snapRects(layout, visible, ids),
    points: stillJunctions(connections, layout.routes, ids),
    pipes: stretchedPipes(connections, layout.routes, ids),
  };
}

// The step is as long as needed to reach the next grid line, also for a widget that is not on the grid.
export function stepsFrom(anchor: Point, axis: Axis, count: number): number {
  const lines = roundTo(anchor[axis] / STEP, 3);
  return roundTo(((count > 0 ? Math.floor(lines) : Math.ceil(lines)) + count) * STEP - anchor[axis], 2);
}

// Moves new parts by less than a step, until the first widget is on the grid.
export function settle(parts: SchematicDocument): SchematicDocument {
  const [first] = placeWidgets(parts.widgets.slice(0, 1)).values();
  if (!first) return parts;
  const { x, y } = anchorOf(first);
  return moveWidgets(parts, new Set(parts.widgets.map(({ id }) => id)), { x: roundTo(toStep(x) - x, 2), y: roundTo(toStep(y) - y, 2) });
}

export const snapPlan = (
  { anchor, moving, others, points, pipes }: MovePlan,
  by: Point,
  reach: Readonly<Record<Axis, number>> | "steps",
  lockedAxis?: Axis,
) =>
  snapMove({ ...moving, rect: { ...moving.rect, ...translate(moving.rect, by) } }, others, points, reach === "steps" ? HALF_STEP : reach, {
    lockedAxis,
    anchor: reach === "steps" ? translate(anchor, by) : undefined,
    pipes: pipes.map((pipe) => ({ ...pipe, end: translate(pipe.end, by) })),
  });

function stillJunctions(connections: readonly Connection[], routes: Routes, movingIds: ReadonlySet<string>): Point[] {
  const isAffected = connectionTest(connections, (id) => movingIds.has(id), "some");
  return connections.flatMap(({ id, from, to }) => {
    const route = routes.get(id) ?? [];
    if (route.length < 2 || isAffected(from) || isAffected(to)) return [];
    return [...(isTap(from) ? [route[0]] : []), ...(isTap(to) ? [route[route.length - 1]] : [])];
  });
}

function stretchedPipes(connections: readonly Connection[], routes: Routes, movingIds: ReadonlySet<string>): Pipe[] {
  const isMoving = connectionTest(connections, (id) => movingIds.has(id), "every");
  const isAffected = connectionTest(connections, (id) => movingIds.has(id), "some");
  return connections.flatMap(({ id, from, to, waypoints }): Pipe[] => {
    const isForward = isMoving(from) && !isAffected(to);
    if (!isForward && !(isMoving(to) && !isAffected(from))) return [];
    const route = isForward ? (routes.get(id) ?? []) : (routes.get(id) ?? []).toReversed();
    if (route.length < 2) return [];
    const direction = axisOf(route[0], route[1]);
    const axis = otherAxis(direction);
    const last = route.length - 1;
    const endsAlike = axisOf(route[last - 1], route[last]) === direction;
    const targets = [...(endsAlike ? [route[last]] : []), ...(waypoints && last >= 3 ? [route[2]] : [])];
    return targets.map((p) => ({ axis, end: route[0], stop: { position: p[axis], anchors: [p[direction]] } }));
  });
}
