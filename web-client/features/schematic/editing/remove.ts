import { areJoinable, dropBrokenConnections, hangsFrom, isTap, sameEnds, type Connection, type ConnectionEnd } from "../model/connection.ts";
import type { SchematicDocument } from "../model/document.ts";
import { endPoint, type Layout } from "../model/ports.ts";
import { closestT } from "../routing/junctions.ts";
import { resolveRoutes } from "../routing/routes.ts";

/**
 * Deletes widgets and connections without cutting off the lines that branch from them:
 * - When two or more branches remain, they are joined into one connection.
 * - A connection chosen by itself is kept if a single branch still needs it. Its id is returned in `blockedIds`.
 */
export function removeItems(
  document: SchematicDocument,
  ids: ReadonlySet<string>,
  layout: Layout,
): { document: SchematicDocument; blockedIds: ReadonlySet<string> } {
  const widgets = document.widgets.filter((w) => !ids.has(w.id));
  const placed = new Map([...layout.placed].filter(([id]) => !ids.has(id)));
  const routes = new Map(layout.routes);
  const blockedIds = new Set<string>();
  let connections = document.connections;

  const isLoose = (end: ConnectionEnd) => !isTap(end) && !placed.has(end.widgetId);
  const hasLooseEnd = (c: Connection) => isLoose(c.from) || isLoose(c.to);

  for (;;) {
    const doomed =
      connections.find((c) => hasLooseEnd(c) && !blockedIds.has(c.id)) ?? connections.find((c) => ids.has(c.id) && !blockedIds.has(c.id));
    if (!doomed) break;

    const tapsDoomed = (end: ConnectionEnd) => isTap(end) && end.connectionId === doomed.id;
    const branches = connections.filter((c) => c.id !== doomed.id && !ids.has(c.id) && (tapsDoomed(c.from) || tapsDoomed(c.to)));
    const remainingEnds = [
      ...(ids.has(doomed.id) ? [] : [doomed.from, doomed.to].map((end) => ({ end, branch: null }))),
      ...branches.map((branch) => ({ end: tapsDoomed(branch.from) ? branch.to : branch.from, branch })),
    ].filter(({ end }) => !isLoose(end) && !tapsDoomed(end));

    const pair = firstPair(remainingEnds, (a, b) => areJoinable(a.end, b.end));
    const replaced = new Set([doomed.id, ...(pair ?? []).flatMap(({ branch }) => (branch ? [branch.id] : []))]);
    const others = connections.filter((c) => !replaced.has(c.id));
    const joined = pair && joinEnds(pair[0], pair[1], others);
    if (!joined) {
      if (branches.length > 0 && ids.has(doomed.id) && !hasLooseEnd(doomed)) blockedIds.add(doomed.id);
      else connections = connections.filter((c) => c.id !== doomed.id);
      continue;
    }

    // Move the remaining branches from the old lines to the joined one, as close as possible to where they were.
    const withJoined = others.includes(joined) ? others : [...others, joined];
    const line = resolveRoutes(withJoined, placed).get(joined.id) ?? [];
    const moveBranch = (end: ConnectionEnd): ConnectionEnd => {
      if (!isTap(end) || !replaced.has(end.connectionId)) return end;
      const point = endPoint(end, { placed, routes });
      return { connectionId: joined.id, t: point && line.length > 1 ? closestT(line, point, 0) : end.t };
    };
    connections = withJoined.map((c) => {
      const from = moveBranch(c.from),
        to = moveBranch(c.to);
      return c.id === joined.id || (from === c.from && to === c.to) ? c : { ...c, from, to, waypoints: undefined };
    });
    routes.set(joined.id, line);
  }

  const next = dropBrokenConnections(connections, new Set(placed.keys()));
  const isUnchanged = widgets.length === document.widgets.length && next === document.connections;
  return { document: isUnchanged ? document : { ...document, widgets, connections: next }, blockedIds };
}

interface RemainingEnd {
  readonly end: ConnectionEnd;
  /** The branch this end belongs to, or null for the deleted connection itself. */
  readonly branch: Connection | null;
}

/** One connection between two ends: an existing one if there is, otherwise a branch extended to reach both. */
function joinEnds(a: RemainingEnd, b: RemainingEnd, others: readonly Connection[]): Connection | null {
  const ends = { from: a.end, to: b.end };
  const existing = others.find((c) => sameEnds(c, ends));
  if (existing) return existing;
  const branch = a.branch ?? b.branch;
  if (!branch) return null;
  const joined = { ...branch, ...ends, waypoints: undefined };
  const makesLoop = [joined.from, joined.to].some((end) => isTap(end) && hangsFrom(end.connectionId, joined.id, [...others, joined]));
  return makesLoop ? null : joined;
}

function firstPair<T>(items: readonly T[], matches: (a: T, b: T) => boolean): [T, T] | null {
  for (const [i, a] of items.entries()) {
    const b = items.slice(i + 1).find((other) => matches(a, other));
    if (b) return [a, b];
  }
  return null;
}
