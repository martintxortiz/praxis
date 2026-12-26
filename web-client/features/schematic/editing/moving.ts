import { connectionTest, isTap, type Connection } from "../model/connection.ts";
import { axisOf, otherAxis, rectsIntersect, translate, unionRects, type Axis, type Point, type Rect } from "../model/geometry.ts";
import { defaultPortT, type Layout, type Routes } from "../model/ports.ts";
import type { Widget } from "../widgets/registry.ts";
import { snapMove, type Pipe, type SnapRect } from "./snapping.ts";

/** The parts of the schematic that matter while a selection moves, worked out once at the start. */
export interface MovePlan {
  readonly moving: SnapRect;
  readonly others: readonly SnapRect[];
  /** Junctions of connections that stay where they are. */
  readonly points: readonly Point[];
  /** Connections between something that moves and something that does not. */
  readonly pipes: readonly Pipe[];
}

const CENTER = { x: 0.5, y: 0.5 };
/** Symbols line up by their pipes, which do not always run through the middle. */
const flowOf = (widget: Widget): Point => ({ x: defaultPortT(widget, "top"), y: defaultPortT(widget, "left") });

export const snapRects = ({ placed }: Layout, visible: Rect, exceptIds: ReadonlySet<string>): SnapRect[] =>
  [...placed.values()]
    .filter(({ widget, rect }) => !exceptIds.has(widget.id) && rectsIntersect(rect, visible))
    .map(({ widget, rect }) => ({ rect, flow: flowOf(widget) }));

export function planMove(layout: Layout, connections: readonly Connection[], ids: ReadonlySet<string>, visible: Rect): MovePlan | null {
  const moving = [...layout.placed.values()].filter(({ widget }) => ids.has(widget.id));
  const bounds = unionRects(moving.map(({ rect }) => rect));
  if (!bounds) return null;
  return {
    moving: { rect: bounds, flow: moving.length === 1 ? flowOf(moving[0].widget) : CENTER },
    others: snapRects(layout, visible, ids),
    points: stillJunctions(connections, layout.routes, ids),
    pipes: stretchedPipes(connections, layout.routes, ids),
  };
}

export const snapPlan = ({ moving, others, points, pipes }: MovePlan, by: Point, reach: Readonly<Record<Axis, number>>, lockedAxis?: Axis) =>
  snapMove({ ...moving, rect: { ...moving.rect, ...translate(moving.rect, by) } }, others, points, reach, {
    lockedAxis,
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

/** Where the moving end of each stretched connection has to be for the line to run straight on. */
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
    // Level with the other end, or with the next stretch in the same direction when the line was shaped by hand.
    const endsAlike = axisOf(route[last - 1], route[last]) === direction;
    const targets = [...(endsAlike ? [route[last]] : []), ...(waypoints && last >= 3 ? [route[2]] : [])];
    return targets.map((p) => ({ axis, end: route[0], stop: { position: p[axis], anchors: [p[direction]] } }));
  });
}
