import { choice, color, flag, number, text, type ValuesOf } from "./fields.ts";
import type { Point, Side } from "./geometry.ts";
import { COLORS, LIMITS } from "./style.ts";

/** An end attached to the side of a widget. */
export interface WidgetEnd {
  readonly widgetId: string;
  readonly side: Side;
  /** Position along the side, 0 to 1. Omitted means the side's default port. */
  readonly t?: number;
}

/** An end attached to another connection, forming a junction. */
export interface TapEnd {
  readonly connectionId: string;
  /** Position along the other connection, 0 to 1. */
  readonly t: number;
}

export type ConnectionEnd = WidgetEnd | TapEnd;

export const LINE_STYLES = ["solid", "dashed"] as const;
export const ARROWS = ["none", "start", "end", "both"] as const;

export const connectionFields = {
  label: text(),
  showLabel: flag(true),
  labelSize: number(12, LIMITS.labelSize),
  strokeColor: color(COLORS.line),
  strokeWidth: number(1.5, LIMITS.connectionWidth, 2),
  lineStyle: choice(LINE_STYLES, "solid"),
  arrow: choice(ARROWS, "none"),
};

export interface Connection extends ValuesOf<typeof connectionFields> {
  readonly kind: "connection";
  readonly id: string;
  readonly from: ConnectionEnd;
  readonly to: ConnectionEnd;
  /** Corners placed by hand. Without them the route is worked out automatically. */
  readonly waypoints?: readonly Point[];
}

const T_TOLERANCE = 1e-4;

export const isTap = (end: ConnectionEnd): end is TapEnd => "connectionId" in end;

export function sameEnd(a: ConnectionEnd, b: ConnectionEnd): boolean {
  if (isTap(a)) return isTap(b) && a.connectionId === b.connectionId && Math.abs(a.t - b.t) < T_TOLERANCE;
  if (isTap(b) || a.widgetId !== b.widgetId || a.side !== b.side) return false;
  return a.t === b.t || (a.t !== undefined && b.t !== undefined && Math.abs(a.t - b.t) < T_TOLERANCE);
}

export const sameEnds = (a: Pick<Connection, "from" | "to">, b: Pick<Connection, "from" | "to">) =>
  (sameEnd(a.from, b.from) && sameEnd(a.to, b.to)) || (sameEnd(a.from, b.to) && sameEnd(a.to, b.from));

/** The connection with one end attached somewhere else. Corners placed by hand stay when the end only slides along the same side or line. */
export function reconnected(connection: Connection, end: "from" | "to", to: ConnectionEnd): Connection {
  const before = connection[end];
  const isSliding = isTap(before) || isTap(to) ? onSameConnection(before, to) : before.widgetId === to.widgetId && before.side === to.side;
  return { ...connection, [end]: to, waypoints: isSliding ? connection.waypoints : undefined };
}

const onSameConnection = (a: ConnectionEnd, b: ConnectionEnd) => isTap(a) && isTap(b) && a.connectionId === b.connectionId;

/** A connection needs two different ends, and they cannot sit on the same line. */
export const areJoinable = (a: ConnectionEnd, b: ConnectionEnd) => !sameEnd(a, b) && !onSameConnection(a, b);

/**
 * Builds a yes/no test for connections from a test for widgets. An end on another connection counts as
 * whatever that connection answers. Loops and missing connections answer no.
 */
export function connectionTest(
  connections: readonly Connection[],
  testWidget: (widgetId: string) => boolean,
  combine: "every" | "some",
): (end: ConnectionEnd) => boolean {
  const byId = new Map(connections.map((c) => [c.id, c]));
  const answers = new Map<string, boolean>();
  const test = (end: ConnectionEnd): boolean => {
    if (!isTap(end)) return testWidget(end.widgetId);
    const id = end.connectionId;
    const known = answers.get(id);
    if (known !== undefined) return known;
    const connection = byId.get(id);
    if (!connection) return false;
    answers.set(id, false); // Stops loops.
    const answer = [connection.from, connection.to][combine](test);
    answers.set(id, answer);
    return answer;
  };
  return test;
}

/** Keeps the connections whose ends still exist, directly or through other connections. */
export function dropBrokenConnections(connections: readonly Connection[], widgetIds: ReadonlySet<string>): readonly Connection[] {
  const isAttached = connectionTest(connections, (id) => widgetIds.has(id), "every");
  const kept = connections.filter((c) => isAttached(c.from) && isAttached(c.to));
  return kept.length === connections.length ? connections : kept;
}

/** True when `connectionId` is, or hangs off, `ancestorId`. Tapping it from the ancestor would make a loop. */
export function hangsFrom(connectionId: string, ancestorId: string | undefined, connections: readonly Connection[]): boolean {
  if (!ancestorId) return false;
  /** Each connection is looked at once, also when several others lead to it. */
  const seen = new Set<string>();
  const isAncestor = (id: string): boolean => {
    if (id === ancestorId) return true;
    if (seen.has(id)) return false;
    seen.add(id);
    const connection = connections.find((c) => c.id === id);
    return connection !== undefined && [connection.from, connection.to].some((end) => isTap(end) && isAncestor(end.connectionId));
  };
  return isAncestor(connectionId);
}

/** Whether a connection between these ends is allowed. `editedId` is the connection being changed, if any. */
export const canConnect = (from: ConnectionEnd, to: ConnectionEnd, connections: readonly Connection[], editedId?: string) =>
  areJoinable(from, to) &&
  !(isTap(to) && hangsFrom(to.connectionId, editedId, connections)) &&
  !connections.some((c) => c.id !== editedId && sameEnds(c, { from, to }));
