import { connectionTest, isTap, type Connection } from "../model/connection.ts";
import { rectsIntersect, translate, unionRects, type Axis, type Point, type Rect } from "../model/geometry.ts";
import { defaultPortT, type Layout, type Routes } from "../model/ports.ts";
import type { Widget } from "../widgets/registry.ts";
import { snapMove, type SnapRect } from "./snapping.ts";

/** The parts of the schematic that matter while a selection moves, worked out once at the start. */
export interface MovePlan {
  readonly moving: SnapRect;
  readonly others: readonly SnapRect[];
  readonly points: readonly Point[];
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
    points: stillEnds(connections, layout.routes, ids),
  };
}

export const snapPlan = ({ moving, others, points }: MovePlan, by: Point, reach: number, lockedAxis?: Axis) =>
  snapMove({ ...moving, rect: { ...moving.rect, ...translate(moving.rect, by) } }, others, points, reach, lockedAxis);

/** Connection ends that stay in place: the far end of moving connections, and the junctions of the others. */
function stillEnds(connections: readonly Connection[], routes: Routes, movingIds: ReadonlySet<string>): Point[] {
  const isAffected = connectionTest(connections, (id) => movingIds.has(id), "some");
  return connections.flatMap(({ id, from, to }) => {
    const route = routes.get(id) ?? [];
    if (route.length < 2) return [];
    const start = route[0],
      end = route[route.length - 1];
    const startMoves = isAffected(from),
      endMoves = isAffected(to);
    if (startMoves !== endMoves) return [startMoves ? end : start];
    return startMoves ? [] : [...(isTap(from) ? [start] : []), ...(isTap(to) ? [end] : [])];
  });
}
