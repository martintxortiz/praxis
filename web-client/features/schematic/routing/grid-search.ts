import { LENGTH, axisOfDirection, growRect, otherAxis, type Axis, type Point, type Rect } from "../model/geometry.ts";

/** Finds the cheapest path along a grid of horizontal and vertical lines (the A* algorithm). */

/** Lines closer than this to a widget are allowed but discouraged. */
export const CLEARANCE = 3;
const BEND_COST = 120;
const TIGHT_GAP_COST = 240;
const REVERSE_COST = BEND_COST * 2;
/** High enough to only cross a widget when there is no other way. */
const CROSSING_COST = 1e9;

interface GridPosition {
  /** Indexes into the grid's `xs` and `ys`. */
  readonly column: number;
  readonly row: number;
  /** Direction pointing away from the widget. */
  readonly out: Point;
}

const DIRECTIONS: readonly Point[] = [
  { x: 1, y: 0 },
  { x: -1, y: 0 },
  { x: 0, y: 1 },
  { x: 0, y: -1 },
];

export function findGridPath(
  xs: readonly number[],
  ys: readonly number[],
  start: GridPosition,
  end: GridPosition,
  obstacles: readonly Rect[],
): Point[] {
  // A state is a grid crossing plus the axis the path arrived on, so that bends can be charged for.
  const stateOf = (column: number, row: number, direction: Point) => (row * xs.length + column) * 2 + (axisOfDirection(direction) === "x" ? 0 : 1);
  const columnOf = (state: number) => (state >> 1) % xs.length;
  const rowOf = (state: number) => Math.floor((state >> 1) / xs.length);
  const straightEnd = stateOf(end.column, end.row, end.out);
  const bentEnd = straightEnd ^ 1;

  const cost = new Float64Array(xs.length * ys.length * 2).fill(Infinity);
  const previous = new Int32Array(cost.length).fill(-1);
  const isDone = new Uint8Array(cost.length);
  const distanceLeft = (column: number, row: number) => Math.abs(xs[column] - xs[end.column]) + Math.abs(ys[row] - ys[end.row]);

  const rowCosts = obstacleCosts("x", xs, ys, obstacles);
  const columnCosts = obstacleCosts("y", ys, xs, obstacles);

  const queue = new PriorityQueue();
  const startState = stateOf(start.column, start.row, start.out);
  cost[startState] = 0;
  queue.push(startState, distanceLeft(start.column, start.row));
  let bestTotal = Infinity;

  while (queue.lowestCost < bestTotal) {
    const state = queue.pop();
    if (isDone[state]) continue;
    isDone[state] = 1;
    if (state === straightEnd || state === bentEnd) {
      bestTotal = Math.min(bestTotal, cost[state] + (state === bentEnd ? BEND_COST : 0));
      continue;
    }

    const column = columnOf(state),
      row = rowOf(state);
    for (const direction of DIRECTIONS) {
      const nextColumn = column + direction.x,
        nextRow = row + direction.y;
      if (nextColumn < 0 || nextColumn >= xs.length || nextRow < 0 || nextRow >= ys.length) continue;
      const next = stateOf(nextColumn, nextRow, direction);
      if (isDone[next]) continue;

      const goesBack = column === start.column && row === start.row && direction.x === -start.out.x && direction.y === -start.out.y;
      const arrivesFromBehind = nextColumn === end.column && nextRow === end.row && direction.x === end.out.x && direction.y === end.out.y;
      let stepCost = Math.abs(xs[nextColumn] - xs[column]) + Math.abs(ys[nextRow] - ys[row]);
      if ((next & 1) !== (state & 1)) stepCost += BEND_COST;
      stepCost +=
        direction.x !== 0 ? rowCosts[row * xs.length + Math.min(column, nextColumn)] : columnCosts[column * ys.length + Math.min(row, nextRow)];
      if (goesBack) stepCost += REVERSE_COST;
      if (arrivesFromBehind) stepCost += REVERSE_COST;
      const total = cost[state] + stepCost;
      if (total >= cost[next]) continue;
      cost[next] = total;
      previous[next] = state;
      queue.push(next, total + distanceLeft(nextColumn, nextRow));
    }
  }

  let state = cost[straightEnd] <= cost[bentEnd] + BEND_COST ? straightEnd : bentEnd;
  const path: Point[] = [];
  if (cost[state] === Infinity) return path;
  for (; state !== -1; state = previous[state]) path.push({ x: xs[columnOf(state)], y: ys[rowOf(state)] });
  return path.reverse();
}

/**
 * What the obstacles add to the cost of every step along `axis`, worked out once because the search asks for each of them many times.
 * The step that starts at `stops[i]` on `lines[j]` is at `j * stops.length + i`.
 */
function obstacleCosts(axis: Axis, stops: readonly number[], lines: readonly number[], obstacles: readonly Rect[]): Float64Array {
  const costs = new Float64Array(stops.length * lines.length);
  const cross = otherAxis(axis);
  // Both lists go up, so the steps and lines that an obstacle covers are next to each other.
  const add = (r: Rect, cost: number) => {
    const start = r[axis],
      end = start + r[LENGTH[axis]],
      near = r[cross],
      far = near + r[LENGTH[cross]];
    let first = 0;
    while (first + 1 < stops.length && stops[first + 1] <= start) first++;
    for (let j = 0; j < lines.length && lines[j] < far; j++) {
      if (lines[j] <= near) continue;
      for (let i = first; i + 1 < stops.length && stops[i] < end; i++) {
        const index = j * stops.length + i;
        if (costs[index] < cost) costs[index] = cost;
      }
    }
  };
  for (const r of obstacles) {
    add(growRect(r, CLEARANCE), TIGHT_GAP_COST);
    add(growRect(r, -0.5), CROSSING_COST);
  }
  return costs;
}

/** Binary heap: `pop` returns the state with the lowest cost. Two lists of numbers, because an object for each entry is slower. */
class PriorityQueue {
  private readonly states: number[] = [];
  private readonly costs: number[] = [];

  get lowestCost() {
    return this.costs.length > 0 ? this.costs[0] : Infinity;
  }

  push(state: number, cost: number) {
    const { states, costs } = this;
    let i = costs.length;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (costs[parent] <= cost) break;
      states[i] = states[parent];
      costs[i] = costs[parent];
      i = parent;
    }
    states[i] = state;
    costs[i] = cost;
  }

  pop(): number {
    const { states, costs } = this;
    const lowest = states[0];
    const state = states.pop()!,
      cost = costs.pop()!;
    if (costs.length === 0) return lowest;
    let i = 0;
    for (;;) {
      let child = i * 2 + 1;
      if (child + 1 < costs.length && costs[child + 1] < costs[child]) child++;
      if (child >= costs.length || cost <= costs[child]) break;
      states[i] = states[child];
      costs[i] = costs[child];
      i = child;
    }
    states[i] = state;
    costs[i] = cost;
    return lowest;
  }
}
