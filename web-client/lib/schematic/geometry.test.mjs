import assert from "node:assert/strict";
import test from "node:test";
import {
  LIMITS,
  RESIZE_HANDLES,
  beginDragSession,
  commitDragSession,
  computeDragSnap,
  computeResizeSnap,
  constrainDragDelta,
  distanceToSegment,
  fitBoundsInViewport,
  hitTestResizeHandle,
  hitTestWidget,
  normalizeRect,
  nudgeDeltaFromKey,
  nudgeWidgets,
  polylineIntersectsRect,
  polylineMidpoint,
  rectsIntersect,
  resetViewportZoom,
  resizeRectFromDrag,
  roundResizedRect,
  screenToWorld,
  selectInMarquee,
  stepDragSession,
  truncateMono,
  unionRects,
  viewportWorldBounds,
  wheelToViewport,
  zoomViewportAt,
} from "./index.ts";

test("computeDragSnap bounds edge and center guides strictly to anchors with zero overhang", () => {
  const other = { x: 100, y: 200, width: 120, height: 60 };
  const nearLeft = computeDragSnap({ x: 103, y: 50, width: 80, height: 40 }, [other], { threshold: 4 });
  assert.equal(nearLeft.x, 100);
  assert.deepEqual(nearLeft.guides, [
    { orientation: "vertical", kind: "edge", position: 100, start: 50, end: 260, anchors: [50, 90, 200, 260] },
  ]);

  const outside = computeDragSnap({ x: 105, y: 50, width: 80, height: 40 }, [other], { threshold: 4 });
  assert.equal(outside.x, 105);
  assert.equal(outside.guides.length, 0);

  const centerAligned = computeDragSnap(
    { x: 150, y: 212, width: 80, height: 40 },
    [{ x: 0, y: 200, width: 100, height: 60 }],
    { threshold: 4 },
  );
  assert.equal(centerAligned.y, 210);
  assert.deepEqual(centerAligned.guides, [
    { orientation: "horizontal", kind: "center", position: 230, start: 50, end: 190, anchors: [50, 190] },
  ]);

  const edgeToCenter = computeDragSnap(
    { x: 140, y: 62, width: 100, height: 80 },
    [{ x: 10, y: 40, width: 100, height: 60 }],
    { threshold: 4 },
  );
  assert.equal(edgeToCenter.y, 60);
  assert.deepEqual(edgeToCenter.guides, [
    { orientation: "horizontal", kind: "edge", position: 100, start: 10, end: 190, anchors: [10, 110, 190] },
  ]);
});

test("computeResizeSnap supports standard, Alt mirror, and Shift proportional resize snapping", () => {
  const other = { x: 100, y: 200, width: 120, height: 60 };
  const snappedSe = computeResizeSnap({ x: 100, y: 100, width: 117, height: 56 }, "se", [other], {
    threshold: 4,
    minWidth: 104,
    minHeight: 56,
  });
  assert.equal(snappedSe.width, 120);
  assert.deepEqual(snappedSe.guides, [
    { orientation: "vertical", kind: "edge", position: 220, start: 100, end: 260, anchors: [100, 156, 200, 260] },
  ]);

  const clampedNw = computeResizeSnap({ x: 98, y: 100, width: 104, height: 56 }, "nw", [other], {
    threshold: 4,
    minWidth: 104,
    minHeight: 56,
  });
  assert.equal(clampedNw.x, 98);
  assert.equal(clampedNw.width, 104);

  const origin = { x: 100, y: 100, width: 100, height: 100 };
  const rightNeighbor = { x: 250, y: 80, width: 60, height: 60 };
  const leftNeighbor = { x: 0, y: 80, width: 50, height: 60 };

  const mirrorSnapped = computeResizeSnap(
    { x: 52, y: 100, width: 196, height: 100 },
    "e",
    [rightNeighbor, leftNeighbor],
    { threshold: 4, minWidth: 16, minHeight: 16, mirror: true, origin },
  );
  assert.equal(mirrorSnapped.x, 50);
  assert.equal(mirrorSnapped.width, 200);
  assert.equal(mirrorSnapped.guides[0]?.position, 250);

  const noOppositeHijack = computeResizeSnap(
    { x: 52, y: 100, width: 196, height: 100 },
    "e",
    [leftNeighbor],
    { threshold: 4, minWidth: 16, minHeight: 16, mirror: true, origin },
  );
  assert.equal(noOppositeHijack.width, 196);
  assert.equal(noOppositeHijack.guides.length, 0);

  const aspectSnapped = computeResizeSnap(
    { x: 100, y: 100, width: 148, height: 148 },
    "se",
    [rightNeighbor],
    { threshold: 4, minWidth: 16, minHeight: 16, keepAspect: true, origin },
  );
  assert.equal(aspectSnapped.width, 150);
  assert.equal(aspectSnapped.height, 150);

  const bothSnapped = computeResizeSnap(
    { x: 52, y: 52, width: 196, height: 196 },
    "se",
    [rightNeighbor],
    { threshold: 4, minWidth: 16, minHeight: 16, mirror: true, keepAspect: true, origin },
  );
  assert.deepEqual({ x: bothSnapped.x, y: bothSnapped.y, w: bothSnapped.width, h: bothSnapped.height }, { x: 50, y: 50, w: 200, h: 200 });
});

test("resizeRectFromDrag and roundResizedRect support mirror, keepAspect, and center parity", () => {
  const origin = { x: 100, y: 100, width: 120, height: 160 };
  const byId = (id) => RESIZE_HANDLES.find((h) => h.id === id);
  const minSize = { minWidth: LIMITS.assetMinSize, minHeight: LIMITS.assetMinSize };

  assert.deepEqual(resizeRectFromDrag(origin, byId("e"), 20, 0, { ...minSize, mirror: true }), {
    x: 80,
    y: 100,
    width: 160,
    height: 160,
  });
  assert.deepEqual(resizeRectFromDrag(origin, byId("se"), -200, -200, { ...minSize, mirror: true }), {
    x: 160 - LIMITS.assetMinSize / 2,
    y: 180 - LIMITS.assetMinSize / 2,
    width: LIMITS.assetMinSize,
    height: LIMITS.assetMinSize,
  });

  const oddOrigin = { x: 100, y: 100, width: 101, height: 51 };
  const mirrorOdd = resizeRectFromDrag(oddOrigin, byId("se"), 5.2, 3.1, { ...minSize, mirror: true });
  assert.equal(mirrorOdd.x + mirrorOdd.width / 2, 150.5);
  assert.equal(mirrorOdd.y + mirrorOdd.height / 2, 125.5);

  assert.deepEqual(resizeRectFromDrag(origin, byId("se"), 60, 20, { ...minSize, keepAspect: true }), {
    x: 100,
    y: 100,
    width: 180,
    height: 240,
  });
  assert.deepEqual(resizeRectFromDrag(origin, byId("e"), 60, 0, { ...minSize, keepAspect: true }), {
    x: 100,
    y: 60,
    width: 180,
    height: 240,
  });
  assert.deepEqual(
    resizeRectFromDrag({ x: 0, y: 0, width: 200, height: 100 }, byId("se"), -190, -190, {
      minWidth: 104,
      minHeight: 56,
      keepAspect: true,
    }),
    { x: 0, y: 0, width: 112, height: 56 },
  );
  assert.deepEqual(
    resizeRectFromDrag(origin, byId("se"), 30, 40, { ...minSize, mirror: true, keepAspect: true }),
    { x: 70, y: 60, width: 180, height: 240 },
  );

  const roundedNW = roundResizedRect({ x: 70.5, y: 60.5, width: 149.5, height: 199.5 }, origin, byId("nw"));
  assert.equal(roundedNW.x + roundedNW.width, origin.x + origin.width);
  assert.equal(roundedNW.y + roundedNW.height, origin.y + origin.height);
});

test("Shift+drag axis lock, drag session, nudge, and marquee selection", () => {
  assert.deepEqual(constrainDragDelta(-100, 25, true), { dx: -100, dy: 0, axis: "x" });
  assert.deepEqual(constrainDragDelta(-30, 180, "x"), { dx: -30, dy: 0, axis: "x" });
  assert.deepEqual(nudgeDeltaFromKey("ArrowLeft", false), { dx: -1, dy: 0 });
  assert.deepEqual(nudgeDeltaFromKey("ArrowRight", true), { dx: 10, dy: 0 });
  assert.equal(nudgeDeltaFromKey("Enter", false), null);

  const fixedMeasure = (w) => ({ x: w.x, y: w.y, width: w.width ?? 100, height: w.height ?? 56 });
  const widgets = [
    { id: "a", channel: "ch_a", x: 100, y: 100, width: 100, height: 56 },
    { id: "b", channel: "ch_b", x: 0, y: 100, width: 100, height: 56 },
  ];
  const session = beginDragSession(widgets, new Set(["a"]), "a", fixedMeasure);
  assert.ok(session);

  const horizStep = stepDragSession(session, { x: 2, y: 300 }, 1, false, { lockAxis: "x" });
  assert.equal(horizStep?.leadPos.x, 0);
  assert.equal(horizStep?.leadPos.y, 100);
  assert.ok(horizStep && horizStep.guides.length > 0 && horizStep.guides.every((g) => g.orientation === "vertical"));

  const unsnapped = stepDragSession(session, { x: 2, y: 300 }, 1, true, { lockAxis: "x" });
  assert.equal(unsnapped?.leadPos.x, 2);
  assert.deepEqual(unsnapped?.guides, []);

  const committed = commitDragSession(widgets, session, "a", { x: 0, y: 100 });
  assert.equal(committed.widgets[0].x, 0);

  const nudged = nudgeWidgets(
    [{ ...widgets[0], x: 1, y: 100 }, widgets[1]],
    new Set(["a"]),
    { dx: -1, dy: 0 },
    fixedMeasure,
  );
  assert.equal(nudged.widgets[0].x, 0);
  assert.ok(nudged.guides.length > 0);

  assert.deepEqual([...selectInMarquee(widgets, new Set(), { x: -10, y: 90, width: 50, height: 50 }, fixedMeasure)], ["b"]);
});

test("viewport transforms, hit testing, polyline math, and mono truncation", () => {
  const vp = { x: 400, y: 300, scale: 2 };
  assert.deepEqual(screenToWorld(vp, { left: 100, top: 50 }, 520, 390), { x: 10, y: 20 });
  assert.deepEqual(viewportWorldBounds({ x: 200, y: 100, scale: 2 }, 800, 600), {
    x: -100,
    y: -50,
    width: 400,
    height: 300,
  });

  assert.deepEqual(
    wheelToViewport(vp, { deltaX: 0, deltaY: 20, deltaMode: 0, shiftKey: true, ctrlKey: false, metaKey: false }, { x: 100, y: 100 }),
    { x: 400, y: 280, scale: 2 },
  );
  assert.deepEqual(
    wheelToViewport(vp, { deltaX: 0, deltaY: 20, deltaMode: 0, shiftKey: false, ctrlKey: true, metaKey: false }, { x: 100, y: 100 }),
    { x: 380, y: 300, scale: 2 },
  );
  const zoomed = wheelToViewport(
    { x: 0, y: 0, scale: 1 },
    { deltaX: 0, deltaY: -100, deltaMode: 0, shiftKey: false, ctrlKey: false, metaKey: false },
    { x: 200, y: 100 },
  );
  assert.ok(zoomed && zoomed.scale > 1 && Math.abs((200 - zoomed.x) / zoomed.scale - 200) < 1e-6);

  const deepZoom = wheelToViewport(
    { x: 0, y: 0, scale: 0.06 },
    { deltaX: 0, deltaY: 300, deltaMode: 0, shiftKey: false, ctrlKey: false, metaKey: false },
    { x: 0, y: 0 },
  );
  assert.equal(deepZoom?.scale, 0.05);

  const zIn = zoomViewportAt({ x: 200, y: 100, scale: 1 }, 1.25, { x: 400, y: 300 });
  assert.equal(zIn?.scale, 1.25);
  assert.deepEqual(resetViewportZoom(zIn, { width: 800, height: 600 }), { x: 200, y: 100, scale: 1 });
  assert.deepEqual(fitBoundsInViewport(null, { width: 800, height: 600 }), { x: 400, y: 300, scale: 1 });
  const fitted = fitBoundsInViewport({ x: 0, y: 0, width: 400, height: 200 }, { width: 800, height: 600 }, { padding: 40, maxScale: 1.5 });
  assert.equal(fitted?.scale, 1.5);
  assert.equal(fitted?.x, 400 - 200 * 1.5);

  assert.equal(truncateMono("hello", 30, 10), "hello");
  assert.equal(truncateMono("hello_world", 30, 10), "hell…");
  assert.equal(truncateMono("hello", 0, 10), "");

  const fixedMeasure = (w) => ({ x: w.x, y: w.y, width: w.width ?? 100, height: w.height ?? 56 });
  const widgets = [
    { id: "a", channel: "ch", x: 0, y: 0, width: 100, height: 56 },
    { id: "b", channel: "ch", x: 50, y: 20, width: 100, height: 56 },
    { id: "c", channel: "ch", x: 500, y: 500, width: 100, height: 56 },
  ];
  assert.equal(hitTestWidget(widgets, { x: 60, y: 30 }, fixedMeasure)?.id, "b");

  const rect = { x: 100, y: 100, width: 120, height: 56 };
  assert.equal(hitTestResizeHandle(rect, { x: 100, y: 100 }, 1)?.id, "nw");
  assert.equal(hitTestResizeHandle(rect, { x: 160, y: 100 }, 1)?.id, "n");
  assert.equal(hitTestResizeHandle(rect, { x: 220, y: 156 }, 2)?.id, "se");

  assert.deepEqual(normalizeRect({ x: 100, y: 80 }, { x: 20, y: 10 }), { x: 20, y: 10, width: 80, height: 70 });
  assert.equal(rectsIntersect({ x: 20, y: 10, width: 80, height: 70 }, { x: 50, y: 50, width: 40, height: 40 }), true);
  assert.equal(unionRects([]), null);

  const poly = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }];
  assert.deepEqual(polylineMidpoint(poly), { x: 100, y: 0 });
  assert.equal(distanceToSegment({ x: 50, y: 5 }, { x: 0, y: 0 }, { x: 100, y: 0 }), 5);
  assert.equal(polylineIntersectsRect(poly, { x: 40, y: -10, width: 20, height: 20 }), true);
  assert.equal(polylineIntersectsRect(poly, { x: 20, y: 20, width: 30, height: 30 }), false);
});

test("asymmetric symbols snap by their flow-port axis for straight pipe alignment", () => {
  // Round Top Valve (40x32, flow Y at y + 21.5) and Diaphragm Valve (40x36, flow Y at y + 25.5)
  const rtv = { id: "rtv", kind: "asset", asset: "round-top-valve", x: 100, y: 100, width: 40, height: 32 };
  const dv = { id: "dv", kind: "asset", asset: "diaphragm-valve", x: 240, y: 97, width: 40, height: 36 };
  const measure = (w) => ({ x: w.x, y: w.y, width: w.width, height: w.height });
  const session = beginDragSession([rtv, dv], new Set(["dv"]), "dv", measure);
  assert.ok(session);
  // rtv flow Y = 121.5; dv flow Y = dv.y + 25.5 -> aligns straight at dv.y = 96!
  const step = stepDragSession(session, { x: 240, y: 97 }, 1, false);
  assert.equal(step?.leadPos.y, 96);

  // Also snaps an asymmetric valve's flow axis directly onto a Flow Valve's centerline.
  const fv = { id: "fv", kind: "asset", asset: "flow-valve", x: 0, y: 100, width: 40, height: 40 }; // center Y = 120
  const rtv2 = { id: "rtv2", kind: "asset", asset: "round-top-valve", x: 140, y: 97, width: 40, height: 32 }; // flow Y = 118.5
  const s2 = beginDragSession([fv, rtv2], new Set(["rtv2"]), "rtv2", measure);
  assert.ok(s2);
  // Aligning flow Y (rtv2.y + 21.5) to fv center (120) -> rtv2.y = 98.5.
  const step2 = stepDragSession(s2, { x: 140, y: 97 }, 1, false);
  assert.equal(step2?.leadPos.y, 98.5);
});
