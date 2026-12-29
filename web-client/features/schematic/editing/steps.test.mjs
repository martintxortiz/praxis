import assert from "node:assert/strict";
import { test } from "node:test";
import { createSymbolWidget, createWidget, readDocument, saveDocument } from "../model/document.ts";
import { anchorOf, endPoint, placeWidgets, portPoint, widgetPorts } from "../model/ports.ts";
import { HALF_STEP, STEP, isOnStep } from "../model/steps.ts";
import { SIZES, SIZE_LENGTH } from "../model/style.ts";
import { symbolLibrary } from "../symbols/library.ts";
import { stepFrame } from "../symbols/symbol.ts";
import { rectOf } from "../widgets/registry.ts";
import { keepEnds, placeOnLine, placeOnSide } from "./attach.ts";
import { SchematicEditor } from "./editor.ts";
import { settle, stepsFrom } from "./moving.ts";

const box = (id, x, y, more = {}) => ({ kind: "asset", asset: "box", id, x, y, width: 120, height: 160, ...more });
const at = (widgetId, side, t) => ({ widgetId, side, ...(t !== undefined && { t }) });
const line = (id, from, to, more = {}) => ({ id, from, to, ...more });
const open = (content) => new SchematicEditor({ content, updatedAt: "1" }, async () => ({ ok: true, value: "2" }), () => {});

test("every built-in symbol fits the grid at every preset, and valves settled in a row share one straight pipe line", () => {
  for (const symbol of symbolLibrary.listBuiltIn()) {
    for (const preset of SIZES) {
      const frame = stepFrame(symbol, SIZE_LENGTH[preset]);
      assert.equal(frame.width % HALF_STEP, 0, `${symbol.id} ${preset} width`);
      assert.equal(frame.height % HALF_STEP, 0, `${symbol.id} ${preset} height`);
    }
    const created = createSymbolWidget(symbol.id, { x: 103, y: 207 });
    const [settled] = settle({ widgets: [created], connections: [] }).widgets;
    const anchor = anchorOf({ widget: settled, rect: rectOf(settled) });
    assert.ok(isOnStep(anchor.x) && isOnStep(anchor.y), `${symbol.id} anchor on step`);
  }

  const row = ["valve", "manual-valve", "round-top-valve", "pneumatic-valve", "diaphragm-valve", "diaphragm-valve-bracket", "relief-valve"].map(
    (id, index) => settle({ widgets: [createSymbolWidget(id, { x: 100 + index * 80, y: 200 })], connections: [] }).widgets[0],
  );
  const pipeYs = row.flatMap((widget) => {
    const placed = { widget, rect: rectOf(widget) };
    return [portPoint(placed, { side: "left" }).y, portPoint(placed, { side: "right" }).y];
  });
  assert.equal(new Set(pipeYs.map((y) => Math.round(y * 100))).size, 1);
});

test("horizontal and corner symbols show ports only on their pipe sides plus existing connections", () => {
  const valve = createSymbolWidget("pneumatic-valve", { x: 100, y: 100 });
  const angle = createSymbolWidget("angle-valve", { x: 200, y: 100 });
  assert.deepEqual(
    widgetPorts({ widget: valve, rect: rectOf(valve) }, []).map(({ end }) => end.side),
    ["right", "left"],
  );
  assert.deepEqual(
    widgetPorts({ widget: angle, rect: rectOf(angle) }, []).map(({ end }) => end.side),
    ["right", "bottom"],
  );
  const extra = line("top", at(valve.id, "top"), at(angle.id, "top"));
  assert.deepEqual(
    widgetPorts({ widget: valve, rect: rectOf(valve) }, [extra]).map(({ end }) => end.side),
    ["right", "left", "top"],
  );
});

test("new cards have heights on the grid and share widths across nearby text lengths", () => {
  for (const kind of ["channel", "label", "button", "toggle", "sequence"]) {
    for (const size of SIZES) {
      const widget = createWidget(kind, { x: 0, y: 0 }, { size });
      const { width, height } = rectOf(widget);
      assert.equal(height % HALF_STEP, 0, `${kind} ${size} height=${height}`);
      assert.equal(width % (STEP * 2), 0, `${kind} ${size} width=${width}`);
    }
  }
  const a = createWidget("channel", { x: 0, y: 0 }, { label: "LOX Tank" });
  const b = createWidget("channel", { x: 0, y: 0 }, { label: "Fuel Tank" });
  assert.equal(rectOf(a).width, rectOf(b).width);
});

test("an old drawing without grid fields opens with its old sizes and saves unchanged", () => {
  const old = {
    components: [
      { kind: "asset", asset: "manual-valve", id: "mv", x: 13, y: 27, width: 40, height: 24 },
      { kind: "asset", asset: "pneumatic-valve", id: "pv", x: 97, y: 15, width: 40, height: 36 },
      { id: "ch", channel: "p_lox", title: "LOX", x: 205, y: 31 },
      { kind: "button", id: "btn", label: "Purge", x: 205, y: 113 },
      { kind: "toggle", id: "tog", label: "Heater", x: 205, y: 177 },
      { kind: "asset", asset: "box", id: "tank", x: 3, y: 119, width: 115, height: 153 },
    ],
    connections: [
      line("c1", at("mv", "right"), at("pv", "left")),
      line("c2", at("tank", "right", 0.31), at("ch", "left"), { waypoints: [{ x: 153, y: 166 }] }),
    ],
  };
  const { document, skipped } = readDocument(old);
  assert.equal(skipped, 0);
  const byId = new Map(document.widgets.map((w) => [w.id, rectOf(w)]));
  assert.deepEqual([byId.get("mv").width, byId.get("mv").height], [40, 24]);
  assert.deepEqual([byId.get("pv").width, byId.get("pv").height], [40, 36]);
  assert.equal(byId.get("ch").height, 56);
  assert.deepEqual(JSON.parse(JSON.stringify(saveDocument(document))), old);
});

test("several lines on one side land on grid steps with even spacing, and resize keeps them straight", () => {
  const { document } = readDocument({ components: [box("m", 100, 100, { width: 120, height: 160 })] });
  const placed = placeWidgets(document.widgets).get("m");
  const base = { otherRoutes: [], scale: 1, snapping: "steps" };

  // First line starts near y = 143 -> snaps to 140.
  const first = placeOnSide(placed, "right", { x: 220, y: 143 }, { ...base, connections: [] });
  assert.equal(first.point.y, 140);

  // Second line starts nearby at y = 154 -> skips 150 and lands at 160 (20 px spacing).
  const c1 = line("c1", first.end, at("other", "left"));
  const second = placeOnSide(placed, "right", { x: 220, y: 154 }, { ...base, connections: [c1] });
  assert.equal(second.point.y, 160);

  // Ending a line straight across from an anchor at y = 150 lands directly at 150.
  const straight = placeOnSide(placed, "right", { x: 220, y: 152 }, { ...base, connections: [c1] }, { anchorPoint: { x: 300, y: 150 } });
  assert.equal(straight.point.y, 150);

  // Branching from a horizontal line snaps to the grid.
  const branch = placeOnLine("c1", [{ x: 100, y: 140 }, { x: 300, y: 140 }], { x: 194, y: 142 }, { scale: 1, snapping: "steps" });
  assert.deepEqual(branch.point, { x: 200, y: 140 });

  // Growing the box keeps the port at y = 140.
  const grown = { ...placed.widget, height: 240 };
  const [kept] = keepEnds([c1], placeWidgets([placed.widget]), placeWidgets([grown]));
  assert.equal(portPoint({ widget: grown, rect: rectOf(grown) }, kept.from).y, 140);
});

test("stepsFrom reaches the next grid line from off-grid positions", () => {
  assert.equal(stepsFrom({ x: 14, y: 0 }, "x", 1), 6);
  assert.equal(stepsFrom({ x: 14, y: 0 }, "x", -1), -14);
  assert.equal(stepsFrom({ x: 20, y: 0 }, "x", 1), 20);
  assert.equal(stepsFrom({ x: 20, y: 0 }, "x", -1), -20);
});

test("alignToGrid tidies an old drawing in one undo step and does nothing once aligned", () => {
  const old = {
    components: [
      { kind: "asset", asset: "manual-valve", id: "mv", x: 13, y: 27, width: 40, height: 24 },
      { kind: "asset", asset: "box", id: "m", x: 153, y: 3, width: 117, height: 153 },
      { id: "ch", channel: "p", title: "P", x: 323, y: 44 },
    ],
    connections: [
      line("c1", at("mv", "right"), at("m", "left", 0.25), { waypoints: [{ x: 104, y: 42 }] }),
      line("c2", { kind: "tap", connectionId: "c1", t: 0.43 }, at("ch", "left")),
    ],
  };
  const editor = open(old);
  const before = JSON.stringify(saveDocument(editor.getState().document));
  editor.alignToGrid();
  assert.equal(editor.canUndo, true);
  for (const widget of editor.getState().document.widgets) {
    const rect = rectOf(widget);
    const anchor = anchorOf({ widget, rect });
    assert.ok(isOnStep(anchor.x) && isOnStep(anchor.y), `${widget.id} anchor`);
    assert.equal(rect.height % HALF_STEP, 0, `${widget.id} height`);
  }
  const c1 = editor.getState().document.connections.find(({ id }) => id === "c1");
  assert.ok(isOnStep(c1.waypoints[0].x) && isOnStep(c1.waypoints[0].y));
  assert.ok(isOnStep(endPoint(c1.to, editor.layout).y));

  // Running again adds no extra undo step.
  editor.alignToGrid();
  editor.undo();
  assert.equal(editor.canUndo, false);
  assert.equal(JSON.stringify(saveDocument(editor.getState().document)), before);
});
