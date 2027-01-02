import assert from "node:assert/strict";
import { test } from "node:test";
import { SchematicEditor } from "../editing/editor.ts";
import { snapToGrid } from "../model/steps.ts";
import { CanvasView } from "./canvas-view.ts";
import { placeReadout } from "./draw.ts";
import { press } from "./tools.ts";

globalThis.window = new EventTarget();
globalThis.document = { pointerLockElement: null };
globalThis.requestAnimationFrame = () => 1;
globalThis.cancelAnimationFrame = () => {};

const NO_KEYS = { shiftKey: false, ctrlKey: false, metaKey: false, altKey: false };
const box = (id, x, y, more = {}) => ({ kind: "asset", asset: "box", id, x, y, width: 100, height: 60, ...more });
const at = (widgetId, side, t) => ({ widgetId, side, t });
const line = (id, from, to, more = {}) => ({ id, from, to, ...more });

function open(components, connections = [], scale = 1) {
  const save = async () => ({ ok: true, value: "2" });
  const editor = new SchematicEditor({ content: { components, connections }, updatedAt: "1" }, save, () => {});
  const view = new CanvasView(editor, () => {});
  view.size = { width: 4000, height: 4000 };
  view.viewport = { x: 0, y: 0, scale };
  editor.setEditing(true);
  const send = (type, values) => window.dispatchEvent(Object.assign(new Event(type), NO_KEYS, values));
  return {
    editor,
    view,
    down: (x, y) => press(view, { button: 0, clientX: x, clientY: y, ...NO_KEYS }),
    move: (x, y, keys) => send("mousemove", { clientX: x, clientY: y, ...keys }),
    letGo: (key) => send("keyup", { key }),
    up: () => send("mouseup"),
    positionOf: (id) => {
      const { x, y } = editor.layout.placed.get(id).rect;
      return [x, y];
    },
    routeOf: (id) => editor.layout.routes.get(id).map(({ x, y }) => [x, y]),
    select: (id) => editor.select(new Set([id])),
    selected: () => [...editor.getState().selectedIds],
  };
}

test("a widget stays where it was shown when the button is released", () => {
  const zoomed = open([box("a", 100, 100)], [], 5);
  zoomed.down(700, 700);
  zoomed.move(712, 707);
  const shown = zoomed.positionOf("a");
  zoomed.up();
  assert.deepEqual(zoomed.positionOf("a"), shown);

  for (const [key, held] of [
    ["Shift", { shiftKey: true }],
    ["Alt", { altKey: true }],
  ]) {
    const canvas = open([box("a", 100, 100), box("b", 300, 200)]);
    canvas.down(150, 130);
    canvas.move(192, 227, held);
    const before = canvas.positionOf("a");
    canvas.letGo(key);
    canvas.move(193, 228);
    const [x, y] = canvas.positionOf("a");
    assert.ok(Math.hypot(x - before[0], y - before[1]) < 2, `${key} still works while the hand trembles`);
    canvas.up();
    assert.deepEqual(canvas.positionOf("a"), [x, y]);
  }
});

test("what is lined up stays lined up when the pointer trembles, and lets go when it moves on", (t) => {
  t.mock.method(snapToGrid, "isOn", () => false);
  const canvas = open([box("a", 100, 100), box("b", 300, 200)]);
  canvas.down(150, 130);
  canvas.move(180, 226);
  assert.equal(canvas.positionOf("a")[1], 200);
  canvas.move(180, 224);
  assert.equal(canvas.positionOf("a")[1], 200);
  canvas.move(180, 220);
  assert.equal(canvas.positionOf("a")[1], 190);
});

test("grid snapping puts moves, nudges, resizes, and new connections on steps, and Alt turns it off", () => {
  const canvas = open([box("a", 100, 100, { width: 120, height: 160 }), box("b", 300, 120, { width: 120, height: 160 })]);
  canvas.down(160, 180);
  canvas.move(174, 187);
  assert.deepEqual(canvas.positionOf("a"), [120, 100]);
  canvas.move(174, 187, { altKey: true });
  assert.deepEqual(canvas.positionOf("a"), [114, 107]);
  canvas.up();
  assert.deepEqual(canvas.positionOf("a"), [114, 107]);

  // Nudging from an off-grid position lands on the next grid line.
  canvas.view.nudge("x", 1);
  canvas.view.nudge("y", -1);
  assert.deepEqual(canvas.positionOf("a"), [120, 100]);

  // Starting a line anywhere on a free side connects to the matching grid spot across from it.
  canvas.editor.select(new Set());
  canvas.down(240, 142);
  canvas.move(300, 143);
  canvas.up();
  const [first] = canvas.editor.getState().document.connections;
  assert.deepEqual(canvas.routeOf(first.id), [
    [240, 140],
    [300, 140],
  ]);

  // Resizing keeps existing pipes at the same world position.
  canvas.select("a");
  canvas.down(240, 260);
  canvas.move(240, 303);
  canvas.up();
  assert.equal(canvas.editor.layout.placed.get("a").rect.height, 200);
  assert.deepEqual(canvas.routeOf(first.id), [
    [240, 140],
    [300, 140],
  ]);
});

test("a click with an unsteady hand changes nothing", () => {
  const canvas = open([box("a", 0, 0), box("b", 400, 300)], [line("c", at("a", "right"), at("b", "left"))]);
  const { document } = canvas.editor.getState();
  for (const [x, y] of [
    [50, 30],
    [100, 60],
    [252, 120],
  ]) {
    canvas.select(x === 252 ? "c" : "a");
    canvas.down(x, y);
    canvas.move(x + 2, y + 1);
    canvas.up();
  }
  assert.equal(canvas.editor.getState().document, document);
});

test("zooming during a drag keeps the widget under the pointer", () => {
  const canvas = open([box("a", 100, 100)]);
  canvas.down(150, 130);
  canvas.move(250, 230, { altKey: true });
  canvas.view.setViewport({ x: 0, y: 0, scale: 0.5 });
  canvas.move(250, 230, { altKey: true });
  assert.deepEqual(canvas.positionOf("a"), [450, 430]);
  canvas.up();
});

test("a segment moves as far as the pointer, wherever it was grabbed", () => {
  const canvas = open([box("a", 0, 0), box("b", 400, 300)], [line("c", at("a", "right"), at("b", "left"))]);
  canvas.select("c");
  canvas.down(254, 120);
  canvas.move(274, 120, { altKey: true });
  assert.equal(canvas.routeOf("c")[1][0], 270);
  canvas.up();
});

test("a segment dragged close to straight becomes straight, also when something else to line up with is closer", () => {
  const parts = [box("a", 0, 0, { height: 61 }), box("b", 400, 0, { height: 61 }), box("level", 600, 33)];
  const canvas = open(parts, [line("c", at("a", "right"), at("b", "left"))]);
  canvas.select("c");
  canvas.down(250, 30);
  canvas.move(250, 60, { altKey: true });
  canvas.up();
  const route = canvas.routeOf("c");
  assert.equal(route.length, 6);
  assert.ok(
    route.every(([x, y], i) => i === 0 || x === route[i - 1][0] || y === route[i - 1][1]),
    "no slanted parts",
  );
  canvas.down(250, 61);
  canvas.move(250, 34);
  canvas.up();
  assert.deepEqual(canvas.routeOf("c"), [[100, 30.5], [400, 30.5]]); // prettier-ignore
});

test("the closest line is selected, also when a neighbour is in front or selected already", () => {
  const canvas = open(
    [box("a", 0, 0), box("b", 400, 0)],
    [line("back", at("a", "right", 0.5), at("b", "left", 0.5)), line("front", at("a", "right", 0.55), at("b", "left", 0.55))],
  );
  const click = (y) => {
    canvas.down(200, y);
    canvas.up();
    return canvas.selected();
  };
  assert.deepEqual([click(30), click(33), click(30)], [["back"], ["front"], ["back"]]);
});

test("a dragged widget prefers a straight pipe over lining up with its neighbours", () => {
  const canvas = open([box("a", 0, 0), box("b", 400, 100, { height: 61 })], [line("c", at("a", "right", 0.25), at("b", "left", 0.75))]);
  canvas.down(450, 130);
  canvas.move(450, -2);
  canvas.up();
  const route = canvas.routeOf("c");
  assert.equal(route.length, 2);
  assert.equal(route[0][1], route[1][1]);
});

test("a line shaped by hand keeps its shape when its widget moves past the first corner, or its end slides along", () => {
  const waypoints = [
    { x: 200, y: 30 },
    { x: 200, y: 150 },
    { x: 300, y: 150 },
    { x: 300, y: 330 },
  ];
  const canvas = open([box("a", 0, 0), box("b", 400, 300)], [line("c", at("a", "right"), at("b", "left"), { waypoints })]);
  canvas.select("a");
  canvas.editor.nudge({ x: 120, y: 0 });
  const shape = (x, y) => [[x - 6, y], [x, y], [x, 150], [300, 150], [300, 330], [400, 330]]; // prettier-ignore
  assert.deepEqual(canvas.routeOf("c"), shape(226, 30));
  canvas.editor.reconnect("c", "from", at("a", "right", 0.25));
  assert.deepEqual(canvas.routeOf("c"), shape(226, 15));
  canvas.editor.reconnect("c", "from", at("a", "top"));
  assert.equal(canvas.editor.selectedConnections[0].waypoints, undefined);
});

test("the view scrolls after a drag that leaves it, and the widget stays under the pointer", (t) => {
  t.mock.method(snapToGrid, "isOn", () => false);
  const canvas = open([box("a", 100, 100)]);
  canvas.view.size = { width: 800, height: 600 };
  const frames = [];
  t.mock.method(globalThis, "requestAnimationFrame", (run) => frames.push(run));
  canvas.down(150, 130);
  canvas.move(840, 130);
  const [before] = canvas.positionOf("a");
  assert.match(canvas.view.readout.text, new RegExp(`^X ${before}\\b`));
  for (const run of frames.splice(0)) run(performance.now() + 50);
  const { x, y } = canvas.view.viewport;
  assert.ok(x < 0);
  assert.equal(y, 0);
  assert.ok(Math.abs(canvas.positionOf("a")[0] - (before - x)) <= 1);
  canvas.up();
  assert.equal(canvas.view.readout, null);
  const stopped = canvas.view.viewport;
  for (const run of frames.splice(0)) run(performance.now() + 100);
  assert.equal(canvas.view.viewport, stopped);
});

test("the drag readout sits horizontally centered below the item, and flips above near the bottom edge", () => {
  const badge = { width: 80, height: 20 };
  const canvasSize = { width: 500, height: 400 };
  const viewport = { x: 0, y: 0, scale: 1 };

  const below = placeReadout({ x: 100, y: 100, width: 120, height: 60 }, badge, viewport, canvasSize);
  assert.deepEqual(below, { x: 120, y: 170 });

  const above = placeReadout({ x: 100, y: 330, width: 120, height: 60 }, badge, viewport, canvasSize);
  assert.deepEqual(above, { x: 120, y: 300 });

  const clampedLeft = placeReadout({ x: 0, y: 100, width: 20, height: 60 }, badge, viewport, canvasSize);
  assert.deepEqual(clampedLeft, { x: 4, y: 170 });

  const zoomed = placeReadout({ x: 100, y: 50, width: 50, height: 40 }, badge, { x: 20, y: 10, scale: 2 }, canvasSize);
  assert.deepEqual(zoomed, { x: 230, y: 200 });
});
