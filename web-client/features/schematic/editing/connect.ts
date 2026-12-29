import { lowestBy } from "../../../lib/values.ts";
import { areJoinable, canConnect, hangsFrom, isTap, type ConnectionEnd } from "../model/connection.ts";
import { AXES, closestOnLine, distance, otherAxis, pointInRect, type Axis, type Point, type Side } from "../model/geometry.ts";
import { junctions, pipeSides, type Layout, type PlacedWidget } from "../model/ports.ts";
import { STEP } from "../model/steps.ts";
import { SCREEN } from "../model/style.ts";
import { beyondSide, placeOnLine, placeOnSide, sidesAt, type NearbySide, type Surroundings } from "./attach.ts";
import { mergeGuides, routeStops, type Guide } from "./snapping.ts";

export interface Draft {
  readonly anchor: ConnectionEnd;
  readonly anchorPoint: Point;
  readonly edited?: { readonly id: string; readonly end: "from" | "to" };
  readonly pointer: Point;
  readonly target: Target | null;
}

interface Target {
  readonly end: ConnectionEnd;
  readonly point: Point;
}

interface Search extends Surroundings {
  readonly draft: Draft;
  // In the order they are drawn.
  readonly widgets: readonly PlacedWidget[];
  readonly layout: Layout;
}

export function findTarget(search: Search): Target | null {
  const { draft, widgets } = search;
  const { pointer } = draft;
  const port = findPort(search);
  const junction = findJunction(search);
  if (junction && (!port || distance(pointer, junction.point) < distance(pointer, port.point))) return junction;
  const inside = () => widgets.findLast(({ rect }) => pointInRect(pointer, rect));
  return port ?? findLine(search) ?? firstAllowed(search, onBody(draft, inside()));
}

const isAllowed = ({ draft, connections }: Search, end: ConnectionEnd) => canConnect(draft.anchor, end, connections, draft.edited?.id);

type Candidate = Pick<NearbySide, "placed" | "side">;

const isAnchor = ({ anchor }: Draft, { widget }: PlacedWidget) => !isTap(anchor) && anchor.widgetId === widget.id;

function findPort(search: Search): Target | null {
  const { draft, widgets, scale } = search;
  const { under, sides } = sidesAt(widgets, draft.pointer, scale, SCREEN.portSnap / scale);
  return firstAllowed(search, [...sides, ...onBody(draft, under)]);
}

// Anywhere on a widget is close enough. The side that looks at the start of the line comes first, then the one closest to the pointer.
// A line that starts inside a box is not meant for that box.
function onBody(draft: Draft, placed: PlacedWidget | undefined): Candidate[] {
  const { anchorPoint, pointer } = draft;
  if (!placed || isAnchor(draft, placed) || pointInRect(anchorPoint, placed.rect)) return [];
  const gapTo = (side: Side) => Math.max(0, beyondSide(placed, side, anchorPoint));
  return pipeSides(placed.widget)
    .toSorted((a, b) => gapTo(b) - gapTo(a) || beyondSide(placed, b, pointer) - beyondSide(placed, a, pointer))
    .map((side) => ({ placed, side }));
}

function firstAllowed(search: Search, candidates: readonly Candidate[]): Target | null {
  const { draft, scale, snapping } = search;
  const { anchor, anchorPoint, pointer } = draft;
  const minLoop = snapping === "steps" ? STEP : Math.max(20, (SCREEN.portSnap / scale) * 1.5);
  for (const { placed, side } of candidates) {
    const target = placeOnSide(placed, side, pointer, search, draft);
    const isSameSide = isAnchor(draft, placed) && !isTap(anchor) && anchor.side === side;
    const isTooClose = isSameSide && distance(target.point, anchorPoint) < minLoop;
    if (!isTooClose && isAllowed(search, target.end)) return target;
  }
  return null;
}

function findJunction(search: Search): Target | null {
  const { draft, connections, layout, scale } = search;
  const allowed = junctions(connections, layout).filter(({ end }) => isAllowed(search, end));
  return lowestBy(allowed, ({ point }) => distance(draft.pointer, point), SCREEN.portSnap / scale) ?? null;
}

function findLine({ draft, connections, layout, scale, snapping }: Search): Target | null {
  const { anchor, anchorPoint, pointer, edited } = draft;
  const lines = connections.toReversed().flatMap(({ id }) => {
    const route = layout.routes.get(id) ?? [];
    const closest = closestOnLine(route, pointer);
    if (!closest || hangsFrom(id, edited?.id, connections) || !areJoinable(anchor, { connectionId: id, t: 0.5 })) return [];
    return [{ id, route, distance: closest.distance }];
  });
  const line = lowestBy(lines, (candidate) => candidate.distance, SCREEN.tapSnap / scale);
  return line ? placeOnLine(line.id, line.route, pointer, { scale, snapping }, anchorPoint) : null;
}

export function alignDraft(
  { anchorPoint, pointer, target }: Draft,
  otherRoutes: readonly (readonly Point[])[],
  reach: number,
): { pointer: Point; guides: Guide[] } {
  const guideFromAnchor = (axis: Axis, to: Point): Guide => ({
    axis,
    position: anchorPoint[axis],
    anchors: [anchorPoint[otherAxis(axis)], to[otherAxis(axis)]],
  });
  const isAligned = (point: Point, axis: Axis, tolerance: number, minLength: number) =>
    Math.abs(point[axis] - anchorPoint[axis]) <= tolerance && Math.abs(point[otherAxis(axis)] - anchorPoint[otherAxis(axis)]) > minLength;

  if (!target) {
    const axis = reach > 0 ? AXES.find((a) => isAligned(pointer, a, reach, 2)) : undefined;
    if (!axis) return { pointer, guides: [] };
    const aligned = { ...pointer, [axis]: anchorPoint[axis] };
    return { pointer: aligned, guides: mergeGuides([guideFromAnchor(axis, aligned)]) };
  }

  const { point } = target;
  const guides = AXES.flatMap((axis) => {
    const cross = otherAxis(axis);
    const found = isAligned(point, axis, 0.5, 1) ? [guideFromAnchor(axis, point)] : [];
    if (reach <= 0) return found;
    const anchors = routeStops(otherRoutes, axis)
      .filter((stop) => Math.abs(stop.position - point[axis]) <= 0.6)
      .flatMap((stop) => stop.anchors.filter((a) => Math.abs(a - point[cross]) > 1));
    return anchors.length > 0 ? [...found, { axis, position: point[axis], anchors: [point[cross], ...anchors] }] : found;
  });
  return { pointer: point, guides: mergeGuides(guides) };
}
