import assert from "node:assert/strict";
import test from "node:test";
import {
  RESIZE_HANDLES,
  beginDragSession,
  bringIdsToFront,
  commitDragSession,
  computeDragSnap,
  computeHandleRect,
  computeResizeSnap,
  createWidgetsFromChannels,
  layoutWidgetCard,
  normalizeRect,
  nudgeDeltaFromKey,
  nudgeWidgets,
  rectsIntersect,
  resizeRectFromDrag,
  resizeWidgetInList,
  sameGuides,
  screenToWorld,
  selectInMarquee,
  stepDragSession,
  unionRects,
  wheelToViewport,
} from "./schematic.ts";

test("computeDragSnap bounds edge guides strictly to aligned corners with zero overhang", () => {
  const other = { x: 100, y: 200, width: 120, height: 60 };

  const nearLeft = computeDragSnap({ x: 103, y: 50, width: 80, height: 40 }, [other], {
    threshold: 4,
  });
  assert.equal(nearLeft.x, 100);
  assert.equal(nearLeft.y, 50);
  assert.deepEqual(nearLeft.guides, [
    {
      orientation: "vertical",
      kind: "edge",
      position: 100,
      start: 50,
      end: 260,
      anchors: [50, 90, 200, 260],
    },
  ]);

  const outside = computeDragSnap({ x: 105, y: 50, width: 80, height: 40 }, [other], {
    threshold: 4,
  });
  assert.equal(outside.x, 105);
  assert.equal(outside.guides.length, 0);
});

test("computeDragSnap stops center and edge-to-center guides at exact anchors", () => {
  const leftBox = { x: 0, y: 200, width: 100, height: 60 };
  const rightBox = { x: 150, y: 212, width: 80, height: 40 };

  const centerAligned = computeDragSnap(rightBox, [leftBox], { threshold: 4 });
  assert.equal(centerAligned.y, 210);
  assert.deepEqual(centerAligned.guides, [
    {
      orientation: "horizontal",
      kind: "center",
      position: 230,
      start: 50,
      end: 190,
      anchors: [50, 190],
    },
  ]);

  const edgeToCenter = computeDragSnap(
    { x: 140, y: 62, width: 100, height: 80 },
    [{ x: 10, y: 40, width: 100, height: 60 }],
    { threshold: 4 },
  );
  assert.equal(edgeToCenter.y, 60);
  assert.deepEqual(edgeToCenter.guides, [
    {
      orientation: "horizontal",
      kind: "edge",
      position: 100,
      start: 10,
      end: 190,
      anchors: [10, 110, 190],
    },
  ]);
});

test("computeResizeSnap snaps active resized edges, enforces min dimensions, and isolates axes", () => {
  const other = { x: 100, y: 200, width: 120, height: 60 };

  const snappedSe = computeResizeSnap({ x: 100, y: 100, width: 117, height: 56 }, "se", [other], {
    threshold: 4,
    minWidth: 104,
    minHeight: 56,
  });
  assert.equal(snappedSe.width, 120);
  assert.deepEqual(snappedSe.guides, [
    {
      orientation: "vertical",
      kind: "edge",
      position: 220,
      start: 100,
      end: 260,
      anchors: [100, 156, 200, 260],
    },
  ]);

  const clampedNw = computeResizeSnap({ x: 98, y: 100, width: 104, height: 56 }, "nw", [other], {
    threshold: 4,
    minWidth: 104,
    minHeight: 56,
  });
  assert.equal(clampedNw.x, 98);
  assert.equal(clampedNw.width, 104);

  const sideEast = computeResizeSnap({ x: 100, y: 200, width: 118, height: 60 }, "e", [other], {
    threshold: 4,
    minWidth: 104,
    minHeight: 56,
  });
  assert.equal(sideEast.width, 120);
  assert.equal(sideEast.guides.length, 1);
  assert.equal(sideEast.guides[0].orientation, "vertical");
});

test("sameGuides compares anchors, span, and position", () => {
  const a = [{ orientation: "vertical", kind: "edge", position: 10, start: 0, end: 100, anchors: [0, 40, 100] }];
  const b = [{ orientation: "vertical", kind: "edge", position: 10, start: 0, end: 100, anchors: [0, 40, 100] }];
  const c = [{ orientation: "vertical", kind: "edge", position: 10, start: 0, end: 100, anchors: [0, 60, 100] }];
  assert.equal(sameGuides(a, b), true);
  assert.equal(sameGuides(a, c), false);
});

test("selection geometry, nudge deltas, and z-order bringIdsToFront", () => {
  assert.deepEqual(nudgeDeltaFromKey("ArrowLeft", false), { dx: -1, dy: 0 });
  assert.deepEqual(nudgeDeltaFromKey("ArrowRight", true), { dx: 10, dy: 0 });
  assert.deepEqual(nudgeDeltaFromKey("ArrowUp", true), { dx: 0, dy: -10 });
  assert.deepEqual(nudgeDeltaFromKey("ArrowDown", false), { dx: 0, dy: 1 });
  assert.equal(nudgeDeltaFromKey("Enter", false), null);

  const marquee = normalizeRect({ x: 100, y: 80 }, { x: 20, y: 10 });
  assert.deepEqual(marquee, { x: 20, y: 10, width: 80, height: 70 });
  assert.equal(rectsIntersect(marquee, { x: 50, y: 50, width: 40, height: 40 }), true);
  assert.equal(rectsIntersect(marquee, { x: 101, y: 50, width: 40, height: 40 }), false);

  assert.equal(unionRects([]), null);
  assert.deepEqual(
    unionRects([
      { x: -50, y: -20, width: 100, height: 50 },
      { x: 120, y: 40, width: 80, height: 60 },
    ]),
    { x: -50, y: -20, width: 250, height: 120 },
  );

  const items = [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }];
  assert.deepEqual(bringIdsToFront(items, new Set(["a", "c"])).map((i) => i.id), ["b", "d", "a", "c"]);
  assert.equal(bringIdsToFront(items, new Set(["c", "d"])), items);
});

test("viewport transforms, wheel zoom/pan, card layout, and handle geometry", () => {
  const vp = { x: 400, y: 300, scale: 2 };
  assert.deepEqual(screenToWorld(vp, { left: 100, top: 50 }, 520, 390), { x: 10, y: 20 });

  const panY = wheelToViewport(
    vp,
    { deltaX: 0, deltaY: 20, deltaMode: 0, shiftKey: true, ctrlKey: false, metaKey: false },
    { x: 100, y: 100 },
  );
  assert.deepEqual(panY, { x: 400, y: 280, scale: 2 });

  const panX = wheelToViewport(
    vp,
    { deltaX: 0, deltaY: 20, deltaMode: 0, shiftKey: false, ctrlKey: true, metaKey: false },
    { x: 100, y: 100 },
  );
  assert.deepEqual(panX, { x: 380, y: 300, scale: 2 });

  const zoomed = wheelToViewport(
    { x: 0, y: 0, scale: 1 },
    { deltaX: 0, deltaY: -100, deltaMode: 0, shiftKey: false, ctrlKey: false, metaKey: false },
    { x: 200, y: 100 },
  );
  assert.ok(zoomed && zoomed.scale > 1);
  // Pointer world coordinate (200, 100) remains fixed after zoom.
  assert.ok(Math.abs((200 - zoomed.x) / zoomed.scale - 200) < 1e-6);
  assert.ok(Math.abs((100 - zoomed.y) / zoomed.scale - 100) < 1e-6);

  const layout = layoutWidgetCard({ id: "w1", channel: "turbine", unit: "°C", x: 0, y: 0 }, "15.2");
  assert.ok(layout.width >= 104 && layout.height === 56);
  const nw = RESIZE_HANDLES.find((h) => h.id === "nw");
  assert.ok(nw);
  assert.equal(computeHandleRect(nw, 120, 56, 2).isCorner, true);
  assert.deepEqual(resizeRectFromDrag({ x: 10, y: 20, width: 120, height: 60 }, nw, 10, 0), {
    x: 20,
    y: 20,
    width: 110,
    height: 60,
  });
});

test("canvas state transitions: drag session, nudge, marquee, resize, and channel drop", () => {
  const fixedMeasure = (w) => ({ x: w.x, y: w.y, width: w.width ?? 100, height: w.height ?? 56 });
  const widgets = [
    { id: "a", channel: "ch_a", x: 0, y: 0, width: 100, height: 56 },
    { id: "b", channel: "ch_b", x: 200, y: 100, width: 100, height: 56 },
  ];

  // Multi-drag / snap session
  const session = beginDragSession(widgets, new Set(["a"]), "a", fixedMeasure);
  assert.ok(session);
  const step = stepDragSession(session, { x: 198, y: 0 }, 1, false);
  assert.ok(step);
  assert.equal(step.leadPos.x, 200);
  // Same-width widgets align on left (200), center (250), and right (300)
  assert.equal(step.guides.length, 3);

  const committed = commitDragSession(widgets, session, "a", step.leadPos);
  assert.equal(committed.widgets[0].x, 200);

  // Nudge aligns with other widget
  const nudged = nudgeWidgets(
    [{ ...widgets[0], x: 199, y: 0 }, widgets[1]],
    new Set(["a"]),
    { dx: 1, dy: 0 },
    fixedMeasure,
  );
  assert.equal(nudged.widgets[0].x, 200);
  assert.equal(nudged.guides.length, 3);

  // Marquee selection
  const selected = selectInMarquee(
    widgets,
    new Set(),
    { x: -10, y: -10, width: 50, height: 50 },
    fixedMeasure,
  );
  assert.deepEqual([...selected], ["a"]);

  // Resize snaps east edge
  const resized = resizeWidgetInList(
    widgets,
    "a",
    { x: 0, y: 0, width: 198, height: 56 },
    "e",
    1,
    false,
    fixedMeasure,
  );
  assert.equal(resized.widgets[0].width, 200);
  assert.equal(resized.guides.length, 1);

  // Channel drop stacks vertically
  const dropped = createWidgetsFromChannels(
    [
      { id: "1", key: "k1", name: "Ch 1" },
      { id: "2", key: "k2", name: "Ch 2" },
    ],
    { x: 100, y: 100 },
    (ch) => `id-${ch}`,
  );
  assert.equal(dropped.length, 2);
  assert.equal(dropped[0].id, "id-k1");
  assert.ok(dropped[1].y > dropped[0].y + 56);
});
