import assert from "node:assert/strict";
import { test } from "node:test";
import { saveDocument } from "../model/document.ts";
import { endPoint } from "../model/ports.ts";
import { snapToGrid } from "../model/steps.ts";
import { SchematicEditor } from "./editor.ts";

const at = (widgetId, side, t) => ({ widgetId, side, ...(t && { t }) });
const box = (id, x, y, more = {}) => ({ kind: "asset", asset: "box", id, x, y, width: 101, height: 60, ...more });
const valve = (id, x, y, more = {}) => ({ kind: "asset", asset: "pneumatic-valve", id, x, y, width: 40, height: 40, ...more });
const CONTENT = {
  components: [
    box("tank", 0, 0, { labelPosition: "left" }),
    valve("valve", 200, 90, { rotation: 90 }),
    valve("tilted", 320, 0, { rotation: 30, mirror: true }),
    box("outside", 700, 0),
  ],
  connections: [
    { id: "inner", from: at("tank", "bottom", 0.2), to: at("valve", "left"), waypoints: [{ x: 20, y: 110 }] },
    { id: "short", from: at("tank", "right", 0.3), to: at("valve", "top") },
    {
      id: "outer",
      from: at("tilted", "right"),
      to: at("outside", "left"),
      waypoints: [
        { x: 500, y: 20 },
        { x: 500, y: 30 },
      ],
    },
  ],
};
const open = (ids, content = CONTENT) => {
  const editor = new SchematicEditor(
    { content, updatedAt: "1" },
    async () => ({ ok: true, value: "2" }),
    () => {},
  );
  editor.select(new Set(ids));
  return editor;
};
const GROUP = ["tank", "valve", "tilted"];
const saved = (editor) => JSON.parse(JSON.stringify(saveDocument(editor.getState().document)));
const widget = (editor, id) => editor.getState().document.widgets.find((w) => w.id === id);
const line = (editor, id) => editor.getState().document.connections.find((c) => c.id === id);
const ends = (editor) =>
  editor
    .getState()
    .document.connections.flatMap(({ from, to }) =>
      [from, to].filter((end) => end.widgetId !== "outside").map((end) => endPoint(end, editor.layout)),
    );
const near = (actual, expected) =>
  actual.forEach((p, i) => assert.ok(Math.hypot(p.x - expected[i].x, p.y - expected[i].y) < 0.05, `${i}: ${JSON.stringify([p, expected[i]])}`));

test("a flipped group is a mirror image within the same bounds, with its labels and lines, and flipping it again restores it", () => {
  for (const [turn, axis] of [
    ["flipHorizontal", "x"],
    ["flipVertical", "y"],
  ]) {
    const editor = open(GROUP);
    const before = ends(editor);
    const bounds = editor.boundsOf("selection");
    const middle = axis === "x" ? bounds.x + bounds.width / 2 : bounds.y + bounds.height / 2;
    const mirror = (p) => ({ ...p, [axis]: 2 * middle - p[axis] });
    editor.turnSelected(turn);
    near(ends(editor), before.map(mirror));
    near(line(editor, "inner").waypoints, CONTENT.connections[0].waypoints.map(mirror));
    assert.deepEqual(editor.boundsOf("selection"), bounds);
    assert.equal(widget(editor, "tank").labelPosition, axis === "x" ? "right" : "left");
    assert.equal(line(editor, "outer").waypoints === undefined, axis === "x", "a line to the outside is drawn anew when its side changes");
    editor.turnSelected(turn);
    const restored = saved(editor);
    if (axis === "x") restored.connections[2].waypoints = CONTENT.connections[2].waypoints;
    assert.deepEqual(restored, saved(open(GROUP)));
  }
});

test("a rotated group turns around its middle, keeps whole positions, and turning back restores it", () => {
  const editor = open(GROUP);
  const before = ends(editor);
  editor.turnSelected("clockwise");
  const [first, ...others] = ends(editor);
  const offset = { x: first.x + before[0].y, y: first.y - before[0].x };
  near(
    others,
    before.slice(1).map((p) => ({ x: offset.x - p.y, y: offset.y + p.x })),
  );
  const tank = widget(editor, "tank");
  assert.deepEqual([tank.width, tank.height, tank.labelPosition], [60, 101, "top"]);
  assert.deepEqual([widget(editor, "valve").rotation, widget(editor, "tilted").rotation], [180, 120]);
  for (const id of GROUP) assert.ok(Number.isInteger(widget(editor, id).x * 2) && Number.isInteger(widget(editor, id).y * 2));
  editor.turnSelected("counterclockwise");
  assert.deepEqual(saved(editor).components, saved(open(GROUP)).components);
});

test("a single symbol turns in place and its lines stay on their sides", () => {
  const editor = open(["valve"]);
  const { x, y } = widget(editor, "valve");
  editor.turnSelected("flipVertical");
  const { rotation, mirror, ...flipped } = widget(editor, "valve");
  assert.deepEqual([rotation, mirror, flipped.x, flipped.y], [90, true, x, y]);
  assert.deepEqual(editor.getState().document.connections, open([]).getState().document.connections);
  editor.undo();
  assert.ok(!editor.canUndo);
});

test("a turn that changes nothing is not an undo step", () => {
  const editor = open(["a", "b"], { components: [box("a", 0, 0), box("b", 0, 200)] });
  editor.turnSelected("flipHorizontal");
  assert.ok(!editor.canUndo);
});

test("aligned symbols have their lines at the same height, and other widgets their edges", () => {
  const editor = open(["valve", "tank"]);
  editor.alignSelected("y", "end");
  assert.deepEqual([widget(editor, "tank").y, widget(editor, "valve").y], [70, 90]);
  const upright = open(["a", "b"], { components: [valve("a", 0, 0), valve("b", 100, 33, { width: 80, height: 80 })] });
  upright.alignSelected("y", "center");
  near([endPoint(at("a", "right"), upright.layout)], [{ x: 40, y: endPoint(at("b", "left"), upright.layout).y }]);
});

test("distributed widgets have equal gaps between unchanged outer edges, and round gaps on the grid", (t) => {
  const components = [box("a", 0, 0), box("c", 500, 0, { width: 40 }), box("b", 110, 0, { width: 20 })];
  const onGrid = open(["a", "b", "c"], {
    components: [box("a", 0, 0, { width: 100 }), box("c", 500, 0, { width: 40 }), box("b", 120, 0, { width: 20 })],
  });
  onGrid.distributeSelected("x");
  assert.deepEqual(
    ["a", "b", "c"].map((id) => widget(onGrid, id).x),
    [0, 300, 520],
  );

  t.mock.method(snapToGrid, "isOn", () => false);
  const editor = open(["a", "b", "c"], { components });
  editor.distributeSelected("x");
  assert.deepEqual(
    ["a", "b", "c"].map((id) => widget(editor, id).x),
    [0, 290.5, 500],
  );
  const two = open(["a", "b"], { components });
  two.distributeSelected("x");
  assert.ok(!two.canUndo);
});
