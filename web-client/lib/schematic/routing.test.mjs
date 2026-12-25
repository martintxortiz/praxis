import assert from "node:assert/strict";
import test from "node:test";
import {
  alignDraftCursorAndGuides,
  captureTapAnchors,
  cloneConnectionsForPaste,
  cloneWidgetsForPaste,
  collectConnectionAlignPoints,
  computeDragSnap,
  computeWaypointsFromSegmentDrag,
  createClipboardSnapshot,
  createConnection,
  deleteSchematicSelection,
  findNearestConnectionTapTarget,
  findNearestTapNodeTarget,
  findNearestWidgetPerimeterTarget,
  getConnectionSegmentHandles,
  getExistingTapNodes,
  getSideNormal,
  getWidgetCustomPorts,
  getWidgetDefaultPortT,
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
  reanchorTapConnections,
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

  // Bowtie valves place default flow-side ports on the pinch axis and preserve explicit custom t=0.5 ports.
  const rtv = { id: "rtv-1", kind: "asset", asset: "round-top-valve", x: 100, y: 100, width: 40, height: 32 };
  const dv = { id: "dv-1", kind: "asset", asset: "diaphragm-valve", x: 240, y: 96, width: 40, height: 36 };
  const valvePair = [rtv, dv];
  const valveRectById = (id) => {
    const w = valvePair.find((i) => i.id === id);
    return w ? measureWidgetRect(w) : null;
  };
  const rtvFlowY = rtv.y + rtv.height * getWidgetDefaultPortT(rtv, "right");
  const dvFlowY = dv.y + dv.height * getWidgetDefaultPortT(dv, "left");
  assert.equal(rtvFlowY, 121.5);
  assert.equal(dvFlowY, 121.5);

  const flowSnap = findNearestWidgetPerimeterTarget(
    valvePair,
    { x: 241, y: 120 },
    measureWidgetRect,
    18,
    { widgetId: "rtv-1", side: "right" },
    [],
    { anchorPoint: { x: 140, y: 121.5 }, alignThresholdWorld: 4, centerSnapThresholdWorld: 6 },
  );
  assert.equal(flowSnap?.widgetId, "dv-1");
  assert.equal(flowSnap?.side, "left");
  assert.equal(flowSnap?.t, undefined);
  assert.deepEqual(flowSnap?.point, { x: 240, y: 121.5 });

  const valveConn = createConnection({ widgetId: "rtv-1", side: "right" }, { widgetId: "dv-1", side: "left" }, () => "vc-1");
  const valveRoutes = resolveAllConnectionRoutes([valveConn], valveRectById, {
    getWidgetRadius: (id) => getWidgetPortRadius(valvePair.find((i) => i.id === id)),
    getWidgetDefaultT: (id, side) => getWidgetDefaultPortT(valvePair.find((i) => i.id === id), side),
  });
  assert.deepEqual(valveRoutes.get("vc-1"), [{ x: 140, y: 121.5 }, { x: 240, y: 121.5 }]);

  assert.equal(hitTestWidgetPort(valvePair, new Set(["rtv-1"]), { x: 141, y: 121.5 }, measureWidgetRect, 9)?.side, "right");

  const customHalfConn = parseSchematicConnections(
    [{ id: "vc-half", from: { widgetId: "rtv-1", side: "right", t: 0.5 }, to: { widgetId: "dv-1", side: "left", t: 0.5 } }],
    valvePair,
  );
  assert.equal(customHalfConn[0]?.from.t, 0.5);
  assert.equal(customHalfConn[0]?.to.t, 0.5);

  // Angle valve routes straight from its bottom and right pinch-aligned ports.
  const angle = { id: "av-1", kind: "asset", asset: "angle-valve", x: 100, y: 100, width: 30, height: 42 };
  const targetBox = { id: "tb-1", kind: "asset", asset: "box", x: 100, y: 200, width: 20, height: 40 };
  const angleSet = [angle, targetBox];
  const angleRectById = (id) => {
    const w = angleSet.find((i) => i.id === id);
    return w ? measureWidgetRect(w) : null;
  };
  const angleConn = createConnection({ widgetId: "av-1", side: "bottom" }, { widgetId: "tb-1", side: "top" }, () => "av-c1");
  const angleRoutes = resolveAllConnectionRoutes([angleConn], angleRectById, {
    getWidgetRadius: (id) => getWidgetPortRadius(angleSet.find((i) => i.id === id)),
    getWidgetDefaultT: (id, side) => getWidgetDefaultPortT(angleSet.find((i) => i.id === id), side),
  });
  assert.deepEqual(angleRoutes.get("av-c1"), [{ x: 110, y: 142 }, { x: 110, y: 200 }]);

  // Check valve routes straight along its offset body center axis.
  const check = { id: "cv-1", kind: "asset", asset: "check-valve", x: 100, y: 100, width: 30, height: 32 };
  const checkTarget = { id: "ct-1", kind: "asset", asset: "box", x: 110, y: 20, width: 20, height: 40 };
  const checkSet = [check, checkTarget];
  const checkRectById = (id) => {
    const w = checkSet.find((i) => i.id === id);
    return w ? measureWidgetRect(w) : null;
  };
  const checkConn = createConnection({ widgetId: "cv-1", side: "top" }, { widgetId: "ct-1", side: "bottom" }, () => "cv-c1");
  const checkRoutes = resolveAllConnectionRoutes([checkConn], checkRectById, {
    getWidgetRadius: (id) => getWidgetPortRadius(checkSet.find((i) => i.id === id)),
    getWidgetDefaultT: (id, side) => getWidgetDefaultPortT(checkSet.find((i) => i.id === id), side),
  });
  assert.deepEqual(checkRoutes.get("cv-c1"), [{ x: 120, y: 100 }, { x: 120, y: 60 }]);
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

  // Tap-safe deletion: deleting a trunk with >= 2 independent branches stitches them instead of wiping the whole network.
  const boxE = { id: "e", kind: "asset", asset: "box", x: 150, y: -150, width: 100, height: 80 };
  const netWidgets = [boxA, boxB, boxC, boxD, boxE];
  const netRectById = (id) => {
    const w = netWidgets.find((item) => item.id === id);
    return w ? measureWidgetRect(w) : null;
  };
  const topBranch = { ...createConnection({ widgetId: "e", side: "bottom" }, { kind: "tap", connectionId: "trunk", t: 0.5 }, () => "top-b"), strokeColor: "#4caf50" };
  const botBranch = { ...createConnection({ widgetId: "c", side: "top" }, { kind: "tap", connectionId: "trunk", t: 0.5 }, () => "bot-b"), strokeColor: "#4caf50" };
  const thirdBranch = createConnection({ widgetId: "d", side: "left" }, { kind: "tap", connectionId: "trunk", t: 0.7 }, () => "third-b");
  const multiConns = [trunk, topBranch, botBranch, thirdBranch];
  const multiRoutes = resolveAllConnectionRoutes(multiConns, netRectById);

  const delTrunk = deleteSchematicSelection(netWidgets, multiConns, new Set(), new Set(["trunk"]), {
    routes: multiRoutes,
    getWidgetRect: netRectById,
  });
  assert.deepEqual(delTrunk.blockedConnectionIds, []);
  assert.equal(delTrunk.connections.length, 2);
  const stitched = delTrunk.connections.find((c) => c.from.widgetId === "e" && c.to.widgetId === "c");
  assert.ok(stitched);
  assert.equal(stitched.strokeColor, "#4caf50");
  const retappedThird = delTrunk.connections.find((c) => c.id === "third-b");
  assert.equal(retappedThird?.to.kind, "tap");
  assert.equal(retappedThird?.to.connectionId, stitched.id);

  // Deleting a widget on a tapped trunk re-anchors the trunk to a surviving branch instead of cascade-wiping.
  const delWidgetA = deleteSchematicSelection(netWidgets, [trunk, topBranch, botBranch], new Set(["a"]), new Set(), {
    routes: multiRoutes,
    getWidgetRect: netRectById,
  });
  assert.deepEqual(delWidgetA.blockedConnectionIds, []);
  assert.equal(delWidgetA.connections.length, 2);
  const reanchored = delWidgetA.connections.find((c) => c.from.widgetId === "b" && c.to.widgetId === "e");
  assert.ok(reanchored);
  const keptBot = delWidgetA.connections.find((c) => c.id === "bot-b");
  assert.equal(keptBot?.to.kind, "tap");
  assert.equal(keptBot?.to.connectionId, reanchored.id);

  // Deleting a trunk with only 1 unselected dependent branch is blocked rather than silently deleting the branch.
  const blockedRes = deleteSchematicSelection(netWidgets, [trunk, topBranch], new Set(), new Set(["trunk"]), {
    routes: multiRoutes,
    getWidgetRect: netRectById,
  });
  assert.deepEqual(blockedRes.blockedConnectionIds, ["trunk"]);
  assert.equal(blockedRes.connections, blockedRes.connections);
  assert.equal(blockedRes.connections.length, 2);

  // Explicitly selecting both trunk and its branch deletes both cleanly.
  const explicitBoth = deleteSchematicSelection(netWidgets, [trunk, topBranch], new Set(), new Set(["trunk", "top-b"]), {
    routes: multiRoutes,
    getWidgetRect: netRectById,
  });
  assert.deepEqual(explicitBoth.blockedConnectionIds, []);
  assert.deepEqual(explicitBoth.connections, []);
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

test("tap junctions stay anchored in world coordinates when parent line changes unless blocked by an item", () => {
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

  const fv = { id: "fv", kind: "asset", asset: "box", x: 0, y: 0, width: 40, height: 40 };
  const reg = { id: "reg", kind: "asset", asset: "box", x: 240, y: 0, width: 60, height: 40 };
  const topValve = { id: "top", kind: "asset", asset: "box", x: 120, y: -120, width: 40, height: 40 };
  const botSensor = { id: "bot", kind: "asset", asset: "box", x: 120, y: 120, width: 40, height: 40 };
  const widgets = [fv, reg, topValve, botSensor];
  const rectById = (list) => (id) => {
    const w = list.find((i) => i.id === id);
    return w ? measureWidgetRect(w) : null;
  };

  // Horizontal trunk from x=40 to x=240 (y=20), with 4-way tap junction at x=140 (t=0.5).
  const trunk = createConnection({ widgetId: "fv", side: "right" }, { widgetId: "reg", side: "left" }, () => "trunk");
  const topBranch = createConnection({ widgetId: "top", side: "bottom" }, { kind: "tap", connectionId: "trunk", t: 0.5 }, () => "top-b");
  const botBranch = createConnection({ widgetId: "bot", side: "top" }, { kind: "tap", connectionId: "trunk", t: 0.5 }, () => "bot-b");
  const conns = [trunk, topBranch, botBranch];
  const initRoutes = resolveAllConnectionRoutes(conns, rectById(widgets), { obstacleRects: widgets.map(measureWidgetRect) });
  assert.deepEqual(initRoutes.get("top-b"), [{ x: 140, y: -80 }, { x: 140, y: 20 }]);
  assert.deepEqual(initRoutes.get("bot-b"), [{ x: 140, y: 120 }, { x: 140, y: 20 }]);

  const anchors = captureTapAnchors(conns, initRoutes, { movingWidgetIds: new Set(["reg"]) });

  const assertStraightAtX = (pts, x, y0, y1, label) => {
    assert.equal(pts?.length, 2, label);
    assert.ok(Math.abs(pts[0].x - x) < 0.01 && Math.abs(pts[0].y - y0) < 0.01, label);
    assert.ok(Math.abs(pts[1].x - x) < 0.01 && Math.abs(pts[1].y - y1) < 0.01, label);
  };

  // Moving Regulator left (shortening trunk to x=40..180) keeps junction fixed at x=140 with zero Z-jog.
  const movedLeft = widgets.map((w) => (w.id === "reg" ? { ...w, x: 180 } : w));
  const leftRoutes = resolveAllConnectionRoutes(conns, rectById(movedLeft), {
    tapAnchors: anchors,
    obstacleRects: movedLeft.map(measureWidgetRect),
  });
  assertStraightAtX(leftRoutes.get("top-b"), 140, -80, 20, "top branch live move left");
  assertStraightAtX(leftRoutes.get("bot-b"), 140, 120, 20, "bot branch live move left");

  // Persisting re-anchored t values preserves x=140 even after tapAnchors are cleared.
  const persistedLeft = reanchorTapConnections(conns, anchors, leftRoutes);
  const settledLeftRoutes = resolveAllConnectionRoutes(persistedLeft, rectById(movedLeft), {
    obstacleRects: movedLeft.map(measureWidgetRect),
  });
  assertStraightAtX(settledLeftRoutes.get("top-b"), 140, -80, 20, "top branch persisted move left");
  assertStraightAtX(settledLeftRoutes.get("bot-b"), 140, 120, 20, "bot branch persisted move left");

  // Moving Regulator right (lengthening trunk to x=40..360) also keeps junction fixed at x=140.
  const movedRight = widgets.map((w) => (w.id === "reg" ? { ...w, x: 360 } : w));
  const rightRoutes = resolveAllConnectionRoutes(conns, rectById(movedRight), {
    tapAnchors: anchors,
    obstacleRects: movedRight.map(measureWidgetRect),
  });
  assertStraightAtX(rightRoutes.get("top-b"), 140, -80, 20, "top branch live move right");
  assertStraightAtX(rightRoutes.get("bot-b"), 140, 120, 20, "bot branch live move right");

  // Moving Regulator left PAST x=140 (to x=110..170, covering x=140): higher rule wins — tap shifts clear and no line crosses Regulator.
  const movedOver = widgets.map((w) => (w.id === "reg" ? { ...w, x: 110 } : w));
  const overObstacles = movedOver.map(measureWidgetRect);
  const overRoutes = resolveAllConnectionRoutes(conns, rectById(movedOver), {
    tapAnchors: anchors,
    obstacleRects: overObstacles,
  });
  const topOver = overRoutes.get("top-b");
  const botOver = overRoutes.get("bot-b");
  assertClean(topOver, overObstacles, "top branch avoids regulator when pushed past junction");
  assertClean(botOver, overObstacles, "bot branch avoids regulator when pushed past junction");
  assert.ok(topOver[topOver.length - 1].x <= 105, "junction yields left of regulator with margin");
  assert.equal(topOver[topOver.length - 1].x, botOver[botOver.length - 1].x, "4-way junction stays unified");

  // Moving an unrelated obstacle onto the trunk detours the trunk while keeping the tap anchored without crossing the obstacle.
  const bystander = { id: "obs", kind: "asset", asset: "box", x: 500, y: 500, width: 50, height: 50 };
  const withBystander = [...widgets, bystander];
  const initWithObs = resolveAllConnectionRoutes(conns, rectById(withBystander), {
    obstacleRects: withBystander.map(measureWidgetRect),
  });
  const obsAnchors = captureTapAnchors(conns, initWithObs, { movingWidgetIds: new Set(["obs"]) });
  const movedObs = withBystander.map((w) => (w.id === "obs" ? { ...w, x: 175, y: -5 } : w));
  const obsRects = movedObs.map(measureWidgetRect);
  const detouredRoutes = resolveAllConnectionRoutes(conns, rectById(movedObs), {
    tapAnchors: obsAnchors,
    obstacleRects: obsRects,
  });
  assertClean(detouredRoutes.get("trunk"), obsRects, "trunk detours around unrelated obstacle");
  assertClean(detouredRoutes.get("top-b"), obsRects, "top branch stays clear");
  assertStraightAtX(detouredRoutes.get("top-b"), 140, -80, 20, "top branch stays anchored during obstacle detour");

  // Dragging a segment on a bent trunk keeps taps on unaffected segments fixed in world coordinates.
  const regLow = { ...reg, y: 100 };
  const bentWidgets = [fv, regLow, topValve];
  const bentConns = [
    { ...trunk, waypoints: [{ x: 180, y: 20 }, { x: 180, y: 120 }] },
    createConnection({ widgetId: "top", side: "bottom" }, { kind: "tap", connectionId: "trunk", t: 0.35 }, () => "top-bent"),
  ];
  const bentInit = resolveAllConnectionRoutes(bentConns, rectById(bentWidgets));
  const origTapPt = bentInit.get("top-bent").at(-1);
  const segAnchors = captureTapAnchors(bentConns, bentInit, { changedConnectionIds: new Set(["trunk"]) });
  const bentNextRoutes = resolveAllConnectionRoutes(bentConns, rectById(bentWidgets), {
    waypointOverrides: new Map([["trunk", [{ x: 220, y: 20 }, { x: 220, y: 120 }]]]),
    tapAnchors: segAnchors,
  });
  const nextTapPt = bentNextRoutes.get("top-bent").at(-1);
  assert.ok(Math.abs(nextTapPt.x - origTapPt.x) < 0.5 && Math.abs(nextTapPt.y - origTapPt.y) < 0.5);
});

test("symbol perimeter port snap, whole-segment hit testing, straight-axis resnap, and clean U/L routes", () => {
  // Symbols (including Nozzle/Engine/Thruster) support perimeter node-anywhere snapping just like boxes.
  const box = { id: "b1", kind: "asset", asset: "box", x: 0, y: 0, width: 100, height: 100 };
  const nozzle = { id: "noz-1", kind: "asset", asset: "nozzle", x: 200, y: 100, width: 30, height: 54 };
  const offSnap = findNearestWidgetPerimeterTarget(
    [box, nozzle],
    { x: 201, y: 112 },
    measureWidgetRect,
    18,
    { widgetId: "b1", side: "right" },
    [],
    { anchorPoint: { x: 100, y: 50 }, alignThresholdWorld: 4, centerSnapThresholdWorld: 12 },
  );
  assert.equal(offSnap?.widgetId, "noz-1");
  assert.equal(offSnap?.side, "left");
  assert.ok(offSnap?.t !== undefined && offSnap.t < 0.3);
  assert.equal(offSnap?.point.x, 200);
  assert.ok(Math.abs(offSnap.point.y - 112) < 0.01);

  // Near the midpoint of a symbol edge still magnetically snaps to the center port.
  const centerSnap = findNearestWidgetPerimeterTarget(
    [box, nozzle],
    { x: 201, y: 130 },
    measureWidgetRect,
    18,
    { widgetId: "b1", side: "right" },
    [],
    { anchorPoint: { x: 100, y: 50 }, alignThresholdWorld: 4, centerSnapThresholdWorld: 12 },
  );
  assert.equal(centerSnap?.widgetId, "noz-1");
  assert.equal(centerSnap?.side, "left");
  assert.equal(centerSnap?.t, undefined);
  assert.deepEqual(centerSnap?.point, { x: 200, y: 127 });

  // Whole-segment hit testing hits anywhere along a segment while keeping endpoints clear for reconnecting.
  const zPoints = [{ x: 100, y: 50 }, { x: 200, y: 50 }, { x: 200, y: 200 }, { x: 350, y: 200 }];
  assert.equal(hitTestConnectionSegmentHandle(zPoints, { x: 200, y: 80 }, 1)?.index, 1);
  assert.equal(hitTestConnectionSegmentHandle(zPoints, { x: 320, y: 200 }, 1)?.index, 2);
  assert.equal(hitTestConnectionSegmentHandle(zPoints, { x: 102, y: 50 }, 1), null);
  assert.equal(hitTestConnectionSegmentHandle(zPoints, { x: 348, y: 200 }, 1), null);

  // Dragging a straight segment near its original axis snaps cleanly back to zero waypoints.
  const straight = [{ x: 100, y: 50 }, { x: 300, y: 50 }];
  const resnapped = stepSegmentDrag(straight, 0, { x: 200, y: 52 }, { snapThresholdWorld: 4 });
  assert.deepEqual(resnapped.waypoints, []);

  // Same-side U-route and close perpendicular L-route produce clean minimal bends.
  const uRoute = routeOrthogonalPoints(
    { x: 0, y: 100, width: 80, height: 60 },
    "top",
    { x: 200, y: 120, width: 80, height: 60 },
    "top",
  );
  assert.deepEqual(uRoute, [{ x: 40, y: 100 }, { x: 40, y: 76 }, { x: 240, y: 76 }, { x: 240, y: 120 }]);

  const tightL = routeOrthogonalPoints(
    { x: 0, y: 100, width: 100, height: 40 },
    "right",
    { x: 85, y: 180, width: 40, height: 40 },
    "top",
  );
  assert.deepEqual(tightL, [{ x: 100, y: 120 }, { x: 105, y: 120 }, { x: 105, y: 180 }]);
});
