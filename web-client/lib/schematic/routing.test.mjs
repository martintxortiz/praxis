import assert from "node:assert/strict";
import test from "node:test";
import {
  alignDraftCursorAndGuides,
  cloneConnectionsForPaste,
  cloneWidgetsForPaste,
  collectConnectionAlignPoints,
  computeDragSnap,
  computeWaypointsFromSegmentDrag,
  createClipboardSnapshot,
  createConnection,
  findNearestConnectionTapTarget,
  findNearestTapNodeTarget,
  findNearestWidgetPerimeterTarget,
  getConnectionSegmentHandles,
  getExistingTapNodes,
  getSideNormal,
  getWidgetCustomPorts,
  getWidgetPortPoint,
  getWidgetPortRadius,
  hitTestConnection,
  hitTestConnectionSegmentHandle,
  hitTestTapNode,
  hitTestWidgetPort,
  isValidConnectionTarget,
  measureWidgetRect,
  parseSchematicConnections,
  pruneOrphanConnections,
  resetConnectionWaypoints,
  resolveAllConnectionRoutes,
  resolveHoverTarget,
  routeDraftPoints,
  routeOrthogonalPoints,
  selectConnectionsInMarquee,
  stepSegmentDrag,
  translateInternalConnectionWaypoints,
  wouldCreateTapCycle,
} from "./index.ts";

test("ports, zero-flicker hover, rounded perimeter snapping, and parallel pipes", () => {
  const box = { id: "box-1", kind: "asset", asset: "box", x: 0, y: 0, width: 100, height: 80 };
  const card = { id: "card-1", channel: "ch_p", title: "Press", x: 240, y: 20, width: 120, height: 60 };
  const widgets = [box, card];
  const measure = (w) => ({ x: w.x, y: w.y, width: w.width ?? 104, height: w.height ?? 56 });

  assert.deepEqual(getWidgetPortPoint(measure(box), "right"), { x: 100, y: 40 });
  assert.deepEqual(getSideNormal("top"), { x: 0, y: -1 });

  assert.deepEqual(
    resolveHoverTarget(widgets, { x: 105, y: 40 }, measure, {
      selectedWidgetIds: new Set(),
      currentHoveredWidgetId: "box-1",
      borderTolerance: 6,
      portHitRadius: 9,
    }),
    { hoveredWidgetId: "box-1", hoveredPort: { widgetId: "box-1", side: "right" } },
  );

  const anchor = { widgetId: "box-1", side: "right" };
  const existing = [createConnection(anchor, { widgetId: "card-1", side: "left" }, () => "conn-1")];
  assert.equal(isValidConnectionTarget(anchor, anchor, existing), false);
  assert.equal(isValidConnectionTarget(anchor, { widgetId: "card-1", side: "left" }, existing), false);
  assert.equal(isValidConnectionTarget(anchor, { widgetId: "card-1", side: "top" }, existing), true);
  assert.equal(isValidConnectionTarget(anchor, { widgetId: "box-1", side: "bottom" }, existing), true);
  assert.equal(isValidConnectionTarget(anchor, { widgetId: "card-1", side: "left" }, existing, "conn-1"), true);

  const tankA = { id: "tank-a", kind: "asset", asset: "box", x: 0, y: 0, width: 120, height: 240, borderRadius: 60 };
  const tankB = { id: "tank-b", kind: "asset", asset: "box", x: 300, y: 0, width: 120, height: 240 };
  const tanks = [tankA, tankB];
  const domePt = getWidgetPortPoint(measureWidgetRect(tankA), "top", 0.25, 60);
  assert.equal(domePt.x, 30);
  assert.ok(Math.abs(Math.hypot(domePt.x - 60, domePt.y - 60) - 60) < 1e-6);

  const upperSnap = findNearestWidgetPerimeterTarget(
    tanks,
    { x: 302, y: 60 },
    measureWidgetRect,
    18,
    { widgetId: "tank-a", side: "right" },
    [],
    { anchorPoint: { x: 120, y: 120 }, alignThresholdWorld: 4, centerSnapThresholdWorld: 6 },
  );
  assert.equal(upperSnap?.t, 0.25);

  const centerSnap = findNearestWidgetPerimeterTarget(
    tanks,
    { x: 301, y: 123 },
    measureWidgetRect,
    18,
    { widgetId: "tank-a", side: "right", t: 0.25 },
    [],
    { anchorPoint: { x: 120, y: 60 }, alignThresholdWorld: 4, centerSnapThresholdWorld: 6 },
  );
  assert.equal(centerSnap?.t, undefined);

  const topPipe = createConnection({ widgetId: "tank-a", side: "right", t: 0.25 }, { widgetId: "tank-b", side: "left", t: 0.25 }, () => "p1");
  const botPipe = createConnection({ widgetId: "tank-a", side: "right", t: 0.75 }, { widgetId: "tank-b", side: "left", t: 0.75 }, () => "p2");
  assert.equal(isValidConnectionTarget(botPipe.from, botPipe.to, [topPipe]), true);
  assert.equal(getWidgetCustomPorts([topPipe, botPipe]).get("tank-a")?.length, 2);
  assert.equal(hitTestWidgetPort(tanks, new Set(["tank-a"]), { x: 121, y: 61 }, measureWidgetRect, 9, [topPipe, botPipe])?.t, 0.25);

  const rectById = (id) => {
    const w = tanks.find((i) => i.id === id);
    return w ? measureWidgetRect(w) : null;
  };
  const domePipe = createConnection({ widgetId: "tank-a", side: "top", t: 0.25 }, { widgetId: "tank-b", side: "left", t: 0.25 }, () => "dome");
  const domePts = resolveAllConnectionRoutes([domePipe], rectById, {
    getWidgetRadius: (id) => getWidgetPortRadius(tanks.find((i) => i.id === id)),
  }).get("dome");
  assert.ok(domePts && domePts[0].x === 30 && domePts[0].y > 0 && domePts[1].y < 0);

  const valve = { id: "fv-1", kind: "asset", asset: "flow-valve", x: 100, y: 100, width: 40, height: 40 };
  const valveRad = getWidgetPortRadius(valve);
  assert.equal(valveRad, 20);
  assert.deepEqual(getWidgetPortPoint(measureWidgetRect(valve), "left", 0.5, valveRad), { x: 100, y: 120 });
  const offCenterValvePt = getWidgetPortPoint(measureWidgetRect(valve), "top", 0.25, valveRad);
  assert.ok(Math.abs(Math.hypot(offCenterValvePt.x - 120, offCenterValvePt.y - 120) - 20) < 1e-6);
});

test("line-to-line taps: snapping, topological routing, cycles, cascading prune, and tap-node alignment", () => {
  const boxA = { id: "a", kind: "asset", asset: "box", x: 0, y: 0, width: 100, height: 100 };
  const boxB = { id: "b", kind: "asset", asset: "box", x: 300, y: 0, width: 100, height: 100 };
  const boxC = { id: "c", kind: "asset", asset: "box", x: 150, y: 200, width: 100, height: 100 };
  const boxD = { id: "d", kind: "asset", asset: "box", x: 350, y: 120, width: 80, height: 60 };
  const widgets = [boxA, boxB, boxC, boxD];
  const rectById = (id) => {
    const w = widgets.find((item) => item.id === id);
    return w ? measureWidgetRect(w) : null;
  };

  const trunk = createConnection({ widgetId: "a", side: "right" }, { widgetId: "b", side: "left" }, () => "trunk");
  const initRoutes = resolveAllConnectionRoutes([trunk], rectById);
  const tapSnap = findNearestConnectionTapTarget([trunk], initRoutes, { x: 202, y: 53 }, 14, {
    anchor: { widgetId: "c", side: "top" },
    anchorPoint: { x: 200, y: 200 },
    alignThresholdWorld: 6,
  });
  assert.equal(tapSnap?.t, 0.5);
  assert.deepEqual(tapSnap?.point, { x: 200, y: 50 });

  const branch = createConnection({ widgetId: "c", side: "top" }, { kind: "tap", connectionId: "trunk", t: 0.5 }, () => "branch");
  const subBranch = createConnection({ widgetId: "d", side: "left" }, { kind: "tap", connectionId: "branch", t: 0.5 }, () => "sub");
  const allConns = [subBranch, branch, trunk];
  const resolved = resolveAllConnectionRoutes(allConns, rectById);
  assert.deepEqual(resolved.get("branch"), [{ x: 200, y: 200 }, { x: 200, y: 50 }]);

  assert.equal(wouldCreateTapCycle("trunk", "sub", allConns), true);
  assert.equal(wouldCreateTapCycle("sub", "trunk", allConns), false);

  const parsed = parseSchematicConnections(
    [
      trunk,
      branch,
      subBranch,
      { id: "cyc1", from: { kind: "tap", connectionId: "cyc2", t: 0.5 }, to: { widgetId: "a", side: "top" } },
      { id: "cyc2", from: { kind: "tap", connectionId: "cyc1", t: 0.5 }, to: { widgetId: "b", side: "top" } },
    ],
    widgets,
  );
  assert.deepEqual(parsed.map((c) => c.id), ["trunk", "branch", "sub"]);
  assert.deepEqual(pruneOrphanConnections(allConns, [boxA, boxC, boxD]), []);

  const tapNodes = getExistingTapNodes([trunk, branch], resolved);
  assert.equal(tapNodes.length, 1);
  assert.equal(hitTestTapNode(tapNodes, { x: 204, y: 52 }, 9)?.connectionId, "trunk");
  assert.ok(findNearestTapNodeTarget(tapNodes, { x: 208, y: 56 }, 18, { widgetId: "a", side: "bottom" }, [trunk, branch]));

  const alignPoints = collectConnectionAlignPoints([trunk, branch], resolved, new Set(["c"]));
  const snappedWidget = computeDragSnap({ x: 153, y: 200, width: 100, height: 100 }, [], { threshold: 4, extraPoints: alignPoints });
  assert.equal(snappedWidget.x, 150);

  const clip = createClipboardSnapshot(widgets, new Set(["a", "b", "c"]), { connections: allConns });
  let wSeq = 0;
  let cSeq = 0;
  const pastedW = cloneWidgetsForPaste(clip.widgets, { x: 40, y: 40 }, () => `pw-${++wSeq}`);
  const pastedC = cloneConnectionsForPaste(clip.connections, clip.widgets, pastedW, () => `pc-${++cSeq}`);
  const pastedTrunk = pastedC.find((c) => c.from.widgetId === "pw-1");
  const pastedBranch = pastedC.find((c) => c.from.widgetId === "pw-3");
  assert.deepEqual(pastedBranch?.to, { kind: "tap", connectionId: pastedTrunk?.id, t: 0.5 });
});

test("segment handles, waypoint dragging, alignment against other connections, and hit/marquee", () => {
  const zPoints = [{ x: 100, y: 50 }, { x: 150, y: 50 }, { x: 150, y: 170 }, { x: 200, y: 170 }];
  const handles = getConnectionSegmentHandles(zPoints, 1);
  assert.equal(handles.length, 3);
  assert.equal(hitTestConnectionSegmentHandle(zPoints, { x: 150, y: 110 }, 1)?.index, 1);

  const draggedZ = computeWaypointsFromSegmentDrag(zPoints, 1, { x: 180, y: 110 });
  assert.deepEqual(draggedZ, [{ x: 180, y: 50 }, { x: 180, y: 170 }]);

  const bent = computeWaypointsFromSegmentDrag([{ x: 100, y: 50 }, { x: 300, y: 50 }], 0, { x: 200, y: 10 });
  const snappedStraight = computeWaypointsFromSegmentDrag(
    [{ x: 100, y: 50 }, ...bent, { x: 300, y: 50 }],
    2,
    { x: 200, y: 52 },
    { snapThresholdWorld: 4 },
  );
  assert.deepEqual(snappedStraight, []);

  const connWithWp = { id: "c-wp", from: { widgetId: "a", side: "right" }, to: { widgetId: "b", side: "left" }, waypoints: draggedZ };
  const translated = translateInternalConnectionWaypoints([connWithWp], new Set(["a", "b"]), 10, -5);
  assert.deepEqual(translated[0].waypoints, [{ x: 190, y: 45 }, { x: 190, y: 165 }]);
  assert.equal(resetConnectionWaypoints(translated, new Set(["c-wp"]))[0].waypoints, undefined);

  const upperPipe = [{ x: 200, y: 0 }, { x: 200, y: 120 }];
  const lowerPipe = [{ x: 0, y: 120 }, { x: 220, y: 120 }, { x: 220, y: 300 }, { x: 320, y: 300 }];
  const alignedSeg = stepSegmentDrag(lowerPipe, 1, { x: 202, y: 210 }, { snapThresholdWorld: 4, otherRoutes: [upperPipe] });
  assert.equal(alignedSeg.waypoints[0].x, 200);
  assert.deepEqual(alignedSeg.guides[0]?.anchors, [0, 120, 300]);

  const exactHalf = stepSegmentDrag(lowerPipe, 1, { x: 152, y: 200 }, {
    snapThresholdWorld: 4,
    otherRoutes: [[{ x: 150.5, y: 0 }, { x: 150.5, y: 100 }]],
  });
  assert.equal(exactHalf.waypoints[0].x, 150.5);

  const draftAligned = alignDraftCursorAndGuides({
    anchorPoint: { x: 0, y: 250 },
    cursor: { x: 202, y: 201 },
    snappedPoint: { x: 200, y: 200 },
    snapThresholdWorld: 4,
    otherRoutes: [upperPipe],
  });
  assert.equal(draftAligned.guides[0]?.position, 200);

  const getPts = () => zPoints;
  assert.equal(hitTestConnection([connWithWp], { x: 150, y: 110 }, getPts, 6)?.id, "c-wp");
  assert.deepEqual([...selectConnectionsInMarquee([connWithWp], new Set(), { x: 140, y: 100, width: 20, height: 20 }, getPts)], ["c-wp"]);
});

test("orthogonal routing, draft previews, manual waypoints, and segment drags avoid all obstacles", () => {
  const segmentHitsInterior = (a, b, r) => {
    const rx0 = r.x + 0.5, ry0 = r.y + 0.5, rx1 = r.x + r.width - 0.5, ry1 = r.y + r.height - 0.5;
    if (rx0 >= rx1 || ry0 >= ry1) return false;
    if (Math.abs(a.x - b.x) <= 0.75) {
      const x = (a.x + b.x) / 2;
      return x > rx0 && x < rx1 && Math.max(a.y, b.y) > ry0 && Math.min(a.y, b.y) < ry1;
    }
    if (Math.abs(a.y - b.y) <= 0.75) {
      const y = (a.y + b.y) / 2;
      return y > ry0 && y < ry1 && Math.max(a.x, b.x) > rx0 && Math.min(a.x, b.x) < rx1;
    }
    return true;
  };
  const assertClean = (pts, obstacles, label) => {
    assert.ok(pts && pts.length >= 2, label);
    for (let i = 0; i < pts.length - 1; i++) {
      assert.ok(Math.abs(pts[i].x - pts[i + 1].x) <= 0.75 || Math.abs(pts[i].y - pts[i + 1].y) <= 0.75, label);
      for (const r of obstacles) assert.equal(segmentHitsInterior(pts[i], pts[i + 1], r), false, label);
    }
  };

  const rectA = { x: 0, y: 0, width: 100, height: 100 };
  const rectMid = { x: 160, y: -10, width: 100, height: 120 };
  const rectB = { x: 320, y: 0, width: 100, height: 100 };
  const rectBDown = { x: 260, y: 180, width: 100, height: 100 };

  assertClean(routeOrthogonalPoints(rectA, "right", rectB, "left", { obstacles: [rectA, rectMid, rectB] }), [rectA, rectMid, rectB], "blocked straight");
  const cornerBlocker = { x: 250, y: 10, width: 120, height: 80 };
  assertClean(routeOrthogonalPoints(rectA, "right", rectBDown, "top", { obstacles: [rectA, cornerBlocker, rectBDown] }), [rectA, cornerBlocker, rectBDown], "blocked L");
  const wall = [-220, -110, 0, 110, 220].map((y) => ({ x: 170, y, width: 80, height: 120 }));
  assertClean(routeOrthogonalPoints(rectA, "right", rectB, "left", { obstacles: [rectA, rectB, ...wall] }), [rectA, rectB, ...wall], "stacked wall");
  const closeBlocker = { x: 110, y: -20, width: 100, height: 140 };
  assertClean(routeOrthogonalPoints(rectA, "right", rectB, "left", { obstacles: [rectA, closeBlocker, rectB] }), [rectA, closeBlocker, rectB], "tight 10px gap");
  const flushBlocker = { x: 100, y: -20, width: 100, height: 140 };
  assertClean(routeOrthogonalPoints(rectA, "right", rectB, "left", { obstacles: [rectA, flushBlocker, rectB] }), [rectA, flushBlocker, rectB], "flush seam");

  // Enclosing container exempts itself while still avoiding internal sibling obstacles.
  const container = { x: -40, y: -40, width: 500, height: 220 };
  assertClean(routeOrthogonalPoints(rectA, "right", rectB, "left", { obstacles: [container, rectA, rectMid, rectB] }), [rectA, rectMid, rectB], "enclosing container");

  // Manual waypoints auto-reroute around moved obstacle and resume when cleared.
  const boxA = { id: "a", kind: "asset", asset: "box", x: 0, y: 0, width: 100, height: 100 };
  const boxB = { id: "b", kind: "asset", asset: "box", x: 300, y: 120, width: 100, height: 100 };
  const blocker = { id: "c", kind: "channel", channel: "P1", x: 170, y: 80, width: 70, height: 50 };
  const connWithWp = { id: "c1", from: { widgetId: "a", side: "right" }, to: { widgetId: "b", side: "left" }, waypoints: [{ x: 200, y: 50 }, { x: 200, y: 170 }] };
  const blockedW = [boxA, boxB, blocker];
  const blockedRects = blockedW.map(measureWidgetRect);
  const blockedRoutes = resolveAllConnectionRoutes([connWithWp], (id) => {
    const w = blockedW.find((i) => i.id === id);
    return w ? measureWidgetRect(w) : null;
  }, { obstacleRects: blockedRects });
  assertClean(blockedRoutes.get("c1"), blockedRects, "manual obstructed");

  assertClean(routeDraftPoints(rectA, "right", { x: 340, y: 50 }, null, { obstacles: [rectA, rectMid, rectB] }), [rectA, rectMid], "free draft");

  const zOrig = [{ x: 100, y: 50 }, { x: 145, y: 50 }, { x: 145, y: 170 }, { x: 300, y: 170 }];
  const segBlocker = { x: 170, y: 70, width: 80, height: 80 };
  const dragObs = [rectA, rectBDown, segBlocker];
  const segStep = stepSegmentDrag(zOrig, 1, { x: 200, y: 110 }, { obstacleRects: dragObs });
  assertClean([zOrig[0], ...segStep.waypoints, zOrig[zOrig.length - 1]], dragObs, "segment drag deflection");
});
