import assert from "node:assert/strict";
import { test } from "node:test";
import { channelUnits } from "../channels/units.ts";
import { findTarget } from "./editing/connect.ts";
import { hangsFrom } from "./model/connection.ts";
import { resizeRect, snapMove } from "./editing/snapping.ts";
import { cloneDocument, createSymbolWidget, createWidget, patchDocument, readDocument, reorder, saveDocument } from "./model/document.ts";
import { growRect, lineCrossesRect, rectsIntersect } from "./model/geometry.ts";
import { placeWidgets } from "./model/ports.ts";
import { resolveRoutes } from "./routing/routes.ts";
import catalog from "./symbols/catalog.json" with { type: "json" };
import { symbolLibrary } from "./symbols/library.ts";
import { parseSvg } from "./symbols/svg.ts";
import { createSymbol, readSymbolFile, saveSymbolFile } from "./symbols/symbol.ts";
import { levelOf } from "./widgets/box.ts";
import { channelReading } from "./widgets/channel.ts";
import { MAX_CURVES, withChannels, withNewCurve } from "./widgets/chart.ts";
import { isolatedSamples, sampleAt } from "./widgets/plot.ts";
import { decimalsOf, fixedRange, stableRange } from "./widgets/plot-scale.ts";
import { CanvasView } from "./canvas/canvas-view.ts";
import { ChannelWatch } from "./canvas/channel-watch.ts";
import { controlsOf } from "./canvas/pick.ts";
import { channelHistory } from "../channels/history.ts";
import { telemetry } from "../channels/telemetry.ts";
import { WIDGETS, definitionOf, rectOf } from "./widgets/registry.ts";

const box = (id, x, y, more = {}) => ({ kind: "asset", asset: "box", id, x, y, width: 100, height: 60, ...more });
const line = (id, from, to, more = {}) => ({ id, from, to, ...more });
const at = (widgetId, side) => ({ widgetId, side });
const tap = (connectionId, t) => ({ kind: "tap", connectionId, t });
const read = (components, connections = []) => readDocument({ components, connections }).document;
const layoutOf = ({ widgets, connections }) => {
  const placed = placeWidgets(widgets);
  return { placed, routes: resolveRoutes(connections, placed) };
};

// Saving and loading

test("a saved schematic loads and saves back to the same content", () => {
  const content = {
    components: [
      box("tank", 0, 0, { fillColor: "#112233", label: "LOX", showLabel: true }),
      {
        kind: "asset",
        asset: "flow-valve",
        id: "valve",
        x: 200,
        y: 0,
        width: 40,
        height: 40,
        rotation: 90,
        command: "valve_cmd",
        channel: "valve_state",
      },
      { id: "value", channel: "p_lox", title: "Pressure", x: 0, y: 200, borderWidth: 3 },
      { kind: "label", label: "Title", id: "label", x: 0, y: 300 },
    ],
    connections: [
      line("main", at("tank", "right"), at("valve", "left"), { arrow: "end" }),
      line("branch", tap("main", 0.5), { ...at("value", "top"), t: 0.25 }),
    ],
  };
  const { document, skipped } = readDocument(content);
  assert.equal(skipped, 0);
  assert.deepEqual(
    document.widgets.map((w) => w.kind),
    ["box", "symbol", "channel", "label"],
  );
  assert.deepEqual(JSON.parse(JSON.stringify(saveDocument(document))), content);
});

test("parts that cannot be read are skipped and counted, not trusted", () => {
  const { document, skipped } = readDocument({
    components: [box("a", 0, 0), box("a", 5, 5), box("b", "0", 0), { kind: "asset", asset: "unknown-symbol", id: "c", x: 0, y: 0 }, null],
    connections: [
      line("self", at("a", "left"), at("a", "left")),
      line("gone", at("a", "left"), at("missing", "top")),
      line("orphan", tap("gone", 0.5), at("a", "top")),
    ],
  });
  assert.deepEqual(
    document.widgets.map((w) => w.id),
    ["a"],
  );
  assert.equal(document.connections.length, 0);
  assert.equal(skipped, 7);
  assert.deepEqual(readDocument({ components: "?" }), { document: { widgets: [], connections: [] }, skipped: 0 });
});

test("unusable property values fall back, and numbers are kept within their limits", () => {
  const [widget] = read([box("a", 0, 0, { strokeColor: "javascript:", borderWidth: 999, borderRadius: NaN, showLabel: "yes" })]).widgets;
  assert.deepEqual([widget.strokeColor, widget.strokeWidth, widget.borderRadius, widget.showLabel], ["#ffffff", 32, 2, false]);
});

test("positions and sizes stay small enough to work with", () => {
  const { widgets } = read([{ kind: "label", id: "a", x: 1e300, y: -1e300, width: 1e300, height: 20 }]);
  assert.deepEqual(rectOf(widgets[0]), { x: 1e7, y: -1e7, width: 10_000, height: 20 });
});

test("every kind of widget can be created, saved and loaded", () => {
  for (const kind of Object.keys(WIDGETS)) {
    const widget = kind === "symbol" ? createSymbolWidget("flow-valve", { x: 50, y: 50 }) : createWidget(kind, { x: 50, y: 50 });
    const { width, height } = rectOf(widget),
      min = definitionOf(kind).minSize(widget);
    assert.ok(width >= min.width && height >= min.height, `${kind} starts smaller than its minimum size`);
    const saved = JSON.stringify(saveDocument({ widgets: [widget], connections: [] }));
    assert.equal(JSON.stringify(saveDocument(readDocument(JSON.parse(saved)).document)), saved);
  }
});

test("a box keeps its source, and fills in proportion to the channel's range", () => {
  const source = { channel: "fill", levelColor: "#800080", minValue: -5, maxValue: 5, fillColor: "#ffffff" };
  const saved = saveDocument(read([box("tank", 0, 0, source)])).components[0];
  assert.deepEqual(JSON.parse(JSON.stringify(saved)), box("tank", 0, 0, source));

  const levels = [50, -20, 130].map((value) => levelOf(value, 0, 100));
  assert.deepEqual(levels, [0.5, 0, 1]);
  assert.equal(levelOf(0, -5, 5), 0.5);
  assert.equal(levelOf(25, 100, 0), 0.75); // A swapped range fills the other way around.
  // No value is not the same as an empty tank.
  for (const value of [undefined, null, "50", true, NaN]) assert.equal(levelOf(value, 0, 100), null);
  assert.equal(levelOf(5, 5, 5), null);
});

test("the time after which a widget is stale is 5 seconds unless chosen, and is saved with it", () => {
  const [usual, slow, tooFast] = read([
    { id: "a", channel: "p", x: 0, y: 0 },
    { id: "b", channel: "p", x: 0, y: 0, staleAfter: 60 },
    { kind: "toggle", id: "c", channel: "p", x: 0, y: 0, staleAfter: 0 },
  ]).widgets;
  assert.deepEqual([usual.staleAfter, slow.staleAfter, tooFast.staleAfter], [5, 60, 1]);
  const { components } = saveDocument({ widgets: [usual, slow], connections: [] });
  assert.deepEqual(components.map(({ staleAfter }) => staleAfter), [undefined, 60]);
});

test("choosing another time never leaves a channel without a listener, which would forget its value", (t) => {
  let listening = 0;
  const times = [];
  t.mock.method(telemetry, "subscribe", (_channel, _notify, staleMs) => {
    listening++;
    times.push(staleMs);
    return () => assert.ok(--listening > 0);
  });
  let document = read([{ id: "a", channel: "p", x: 0, y: 0 }]);
  const channels = new ChannelWatch(() => {});
  channels.update(document.widgets);
  document = patchDocument(document, new Set(["a"]), { staleAfter: 30 });
  channels.update(document.widgets);
  channels.update(document.widgets);
  assert.deepEqual([times, listening], [[5000, 30_000], 1]);
});

test("a sample far away from the others is drawn as a dot, because no line reaches it", () => {
  const samples = { times: [0, 10, 100, 200, 210, 220, 300], values: [1, 2, 3, 4, null, 6, 7] };
  assert.deepEqual(isolatedSamples(samples, 50), [2, 3, 5, 6]);
  assert.deepEqual(isolatedSamples(samples, 100), []);
});

test("a chart from before there were several curves keeps its curve", () => {
  const old = { kind: "chart", id: "a", x: 0, y: 0, label: "Tank", channel: "p", lineColor: "#112233", lineWidth: 3, curve: "step", staleAfter: 60 };
  const document = read([old]);
  const [chart] = document.widgets;
  const curve = { channel: "p", staleAfter: 60, name: "", lineColor: "#112233", lineWidth: 3, curve: "step", isVisible: true };
  assert.deepEqual([chart.label, chart.curves], ["Tank", [curve]]);
  const [saved] = JSON.parse(JSON.stringify(saveDocument(document))).components;
  assert.deepEqual(saved, { kind: "chart", id: "a", x: 0, y: 0, width: 360, height: 200, label: "Tank", curves: [curve] });
  assert.deepEqual(read([saved]), document);
});

test("curves get colors of their own, up to a limit, and what cannot be read of them is not trusted", () => {
  let [{ curves }] = read([{ kind: "chart", id: "a", x: 0, y: 0 }]).widgets;
  for (let i = 0; i < 20; i++) curves = withNewCurve(curves);
  assert.equal(curves.length, MAX_CURVES);
  assert.equal(new Set(curves.map(({ lineColor }) => lineColor)).size, MAX_CURVES);
  // The color of a removed curve is free again, and the others keep theirs.
  const removed = curves[1].lineColor;
  assert.equal(withNewCurve(curves.filter((_, i) => i !== 1)).at(-1).lineColor, removed);

  const curvesOf = (raw) => read([{ kind: "chart", id: "a", x: 0, y: 0, curves: raw }]).widgets[0].curves;
  assert.equal(curvesOf(Array(50).fill({ channel: "p" })).length, MAX_CURVES);
  assert.deepEqual(curvesOf([null, { channel: 5, lineWidth: 999 }]).map(({ channel, lineWidth }) => [channel, lineWidth]), [["", 16]]);
  for (const unusable of [[], "?", null]) assert.equal(curvesOf(unusable).length, 1);
});

test("editing a curve to what it already is changes nothing", () => {
  const document = read([{ kind: "chart", id: "a", x: 0, y: 0, curves: [{ channel: "p" }, { channel: "t" }] }]);
  const [{ curves }] = document.widgets;
  const edit = (change) => patchDocument(document, new Set(["a"]), { curves: curves.map((curve) => ({ ...curve, ...change })) });
  assert.equal(edit({}), document);
  assert.deepEqual(edit({ lineWidth: 4 }).widgets[0].curves.map(({ channel, lineWidth }) => [channel, lineWidth]), [["p", 4], ["t", 4]]);
});

test("a chart listens to the channel of every curve", (t) => {
  const listening = new Set();
  t.mock.method(channelHistory, "subscribe", (channel) => {
    listening.add(channel);
    return () => listening.delete(channel);
  });
  let document = read([{ kind: "chart", id: "a", x: 0, y: 0, curves: [{ channel: "p" }, {}, { channel: "t" }] }]);
  const channels = new ChannelWatch(() => {});
  channels.update(document.widgets);
  assert.deepEqual([...listening], ["p", "t"]);
  document = patchDocument(document, new Set(["a"]), { curves: [{ channel: "t" }] });
  channels.update(document.widgets);
  assert.deepEqual([...listening], ["t"]);
});

test("dropped channels fill the curves of a chart that has none yet, once each, up to the limit", () => {
  const keys = (curves) => curves.map(({ channel }) => channel);
  const channels = (...names) => names.map((key) => ({ key, name: key.toUpperCase() }));
  const first = withChannels(withNewCurve([]), channels("p", "t", "p"));
  assert.deepEqual(
    first.map(({ channel, name }) => [channel, name]),
    [
      ["p", "P"],
      ["t", "T"],
    ],
  );
  assert.notEqual(first[0].lineColor, first[1].lineColor);
  assert.deepEqual(keys(withChannels(first, channels("t", "f"))), ["p", "t", "f"]);
  assert.equal(withChannels(first, channels("a", "b", "c", "d", "e", "f", "g")).length, MAX_CURVES);
});

test("pressing a curve in the legend hides it, and pressing it again shows it", () => {
  const chart = (curves, more = {}) => read([{ kind: "chart", id: "a", x: 0, y: 0, width: 360, height: 200, curves, ...more }]).widgets[0];
  const controls = (widget) => controlsOf({ widget, rect: rectOf(widget) });
  const both = chart([{ channel: "p" }, { channel: "t" }]);
  const hidden = { ...both, ...controls(both)[1].change };
  assert.deepEqual(controls(hidden).map(({ label, isOn }) => [label, isOn]), [["p", true], ["t", false]]);
  assert.deepEqual({ ...hidden, ...controls(hidden)[1].change }, both);
  // Without a legend there is nothing to press.
  assert.equal(controls(chart([{ channel: "p" }, { channel: "t" }], { showLegend: false })).length, 0);
});

test("the legend stays inside its chart, however many curves there are", () => {
  const curves = Array.from({ length: MAX_CURVES }, (_, i) => ({ channel: `a_long_channel_name_${i}` }));
  for (const [width, height] of [[160, 96], [360, 200], [900, 200]]) {
    const [widget] = read([{ kind: "chart", id: "a", x: 0, y: 0, width, height, curves }]).widgets;
    const cells = controlsOf({ widget, rect: rectOf(widget) }).map(({ rect }) => rect);
    // In the smallest one, the last row only says how many curves did not fit.
    assert.equal(cells.length, height === 96 ? 1 : MAX_CURVES);
    for (const { x, y, width: cellWidth, height: cellHeight } of cells) {
      assert.ok(x >= 0 && x + cellWidth <= width && y + cellHeight <= height);
    }
    cells.forEach((a, i) => cells.slice(i + 1).forEach((b) => assert.ok(!rectsIntersect(a, growRect(b, -0.5)))));
  }
});

test("pointing at a chart reads the closest sample, but nothing where there is no line", () => {
  const samples = { step: 1, times: [0, 10, 100, 110, 111, 200], values: [1, 2, 3, 4, null, 5] };
  const valueAt = (time) => sampleAt(samples, time, 50)?.value;
  assert.deepEqual([0, 4, 6, 104, 200].map(valueAt), [1, 1, 2, 3, 5]);
  assert.deepEqual([-20, 50, 150, 300].map(valueAt), [undefined, undefined, undefined, undefined]);
  assert.deepEqual([13, 97, 113, 203].map(valueAt), [2, 3, 4, 5]); // Right next to the end of a line.
});

test("a fixed scale takes its limits in any order, unless there is nothing between them", () => {
  assert.deepEqual([fixedRange(0, 50), fixedRange(50, -5)], [[0, 50], [-5, 50]]);
  assert.deepEqual([fixedRange(5, 5), fixedRange(0, 0), fixedRange(1e9, 1e9 + 1e-6)], [null, null, null]);
});

test("the scale of a chart has round limits and only changes when it has to", () => {
  const range = stableRange(null, 40.2, 59.9);
  assert.deepEqual(range, [38, 62]);
  assert.equal(stableRange(range, 45, 61), range);
  assert.deepEqual(stableRange(range, 36, 66), [30, 70]);
  assert.deepEqual(stableRange(range, 50, 54), [49.5, 54.5]);
  for (const value of [0, -3, 28]) {
    const [min, max] = stableRange(null, value, value);
    assert.ok(min < value && value < max);
  }
  assert.deepEqual([5, 0.5, 0.02, 200].map(decimalsOf), [0, 1, 2, 0]);
  // Such as a time in nanoseconds. Adding a small step to it changes nothing, so the labels would never reach the top.
  const [low, high] = stableRange(null, 1.7e18, 1.7e18 + 512);
  assert.ok(high - low > 1e6);
  assert.deepEqual(stableRange([NaN, NaN], 40.2, 59.9), [38, 62]);
});

test("a value shows flow at the selected precision with one decimal place by default", (t) => {
  let value = 190.2;
  t.mock.method(telemetry, "latest", () => value);
  const widget = createWidget("channel", { x: 0, y: 0 }, { channel: "flow" });
  assert.equal(channelReading(widget), "190.2");
  value = 131.55;
  assert.equal(channelReading(widget), "131.6");
  assert.equal(channelReading({ ...widget, precision: 2 }), "131.55");
  value = 0.02631;
  assert.equal(channelReading(widget), "0.0");
  value = 0;
  assert.equal(channelReading(widget), "0.0");
  value = 2;
  assert.equal(channelReading(widget), "2.0");
  value = null;
  assert.equal(channelReading(widget), "--");
});

test("a value is sized to fit the unit of its channel", (t) => {
  t.after(() => channelUnits.set(new Map()));
  const widget = createWidget("channel", { x: 0, y: 0 }, { channel: "p" });
  const { width } = rectOf(widget);
  channelUnits.set(new Map([["p", "a very long unit that is wider than the minimum"]]));
  assert.ok(rectOf(widget).width > width);
});

test("a value that changes length keeps its width for a while, so that the pipes around it stay in place", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 0 });
  let value = 9.9;
  t.mock.method(telemetry, "latest", () => value);
  const widget = createWidget("channel", { x: 0, y: 0 }, { channel: "flicker", precision: 9 });
  const widthOf = (next) => {
    value = next;
    return rectOf(widget).width;
  };
  const narrow = widthOf(9.9);
  const wide = widthOf(1234567.8);
  assert.ok(wide > narrow);
  t.mock.timers.tick(9000);
  assert.equal(widthOf(9.9), wide);
  t.mock.timers.tick(1000);
  assert.equal(widthOf(9.9), narrow);
});

// Editing

test("an edit changes only the items that have the property, and nothing when the value is the same", () => {
  const document = read([box("a", 0, 0), { kind: "toggle", id: "b", x: 0, y: 0 }], [line("c", at("a", "left"), at("b", "left"))]);
  const all = new Set(["a", "b", "c"]);
  const next = patchDocument(document, all, { size: "lg" });
  assert.equal(next.widgets[0], document.widgets[0]);
  assert.equal(next.connections, document.connections);
  assert.equal(next.widgets[1].size, "lg");
  assert.equal(patchDocument(next, all, { size: "lg" }), next);
  assert.equal(patchDocument(next, all, { size: "sideways" }), next);
});

test("pressing a control of a widget turns that control on, inside the widget's own area", () => {
  for (const [kind, count] of [
    ["sequence", 3],
    ["label", 0],
  ]) {
    const widget = createWidget(kind, { x: 0, y: 0 });
    const controls = controlsOf({ widget, rect: rectOf(widget) });
    assert.equal(controls.length, count);
    controls.forEach(({ change, rect }, index) => {
      const pressed = { ...widget, ...change };
      assert.deepEqual(
        controlsOf({ widget: pressed, rect: rectOf(pressed) }).map(({ isOn }) => isOn),
        controls.map((_, i) => i === index),
      );
      const outer = rectOf(widget);
      assert.ok(
        rect.x >= outer.x && rect.x + rect.width <= outer.x + outer.width && rect.y >= outer.y && rect.y + rect.height <= outer.y + outer.height,
      );
    });
  }
});

test("a control that sends a command only shows the state that is reported, and never changes the schematic", (t) => {
  let reported;
  t.mock.method(telemetry, "latest", (channel) => (channel === "lamp_on_state" ? reported : undefined));
  const sent = [];
  const edit = t.mock.fn();
  const view = new CanvasView({ edit }, (request) => sent.push(request));
  const press = (kind, values, index = 0) => {
    const widget = createWidget(kind, { x: 0, y: 0 }, { command: "lamp_on_cmd", channel: "lamp_on_state", ...values });
    const controls = () => controlsOf({ widget, rect: rectOf(widget) });
    const before = controls().map(({ isOn }) => isOn);
    view.pressControl(widget.id, controls()[index]);
    assert.deepEqual(
      controls().map(({ isOn }) => isOn),
      before,
    );
    return { shown: before, sent: sent.pop() };
  };
  const command = "lamp_on_cmd";

  // Unknown is neither on nor off, and there is no opposite of it to send.
  assert.deepEqual(press("toggle", {}), { shown: [undefined, undefined], sent: { command, value: true } });
  assert.deepEqual(press("button", {}), { shown: [undefined], sent: { command, value: null } });
  assert.deepEqual(press("symbol", { symbolId: "flow-valve" }), { shown: [undefined], sent: { command, value: null } });
  reported = false;
  assert.deepEqual(press("toggle", {}), { shown: [false, true], sent: { command, value: true } });
  assert.deepEqual(press("button", {}), { shown: [false], sent: { command, value: true } });
  assert.deepEqual(press("symbol", { symbolId: "flow-valve" }), { shown: [false], sent: { command, value: true } });
  reported = true;
  assert.deepEqual(press("toggle", {}, 1), { shown: [true, false], sent: { command, value: false } });
  assert.deepEqual(press("button", {}), { shown: [true], sent: { command, value: false } });
  assert.deepEqual(press("symbol", { symbolId: "flow-valve" }), { shown: [true], sent: { command, value: false } });
  assert.deepEqual(press("button", { actuation: "on" }), { shown: [true], sent: { command, value: true } });
  assert.deepEqual(press("button", { actuation: "off" }), { shown: [true], sent: { command, value: false } });

  // A stale state is still shown, but what it was is no reason to send the opposite.
  t.mock.method(telemetry, "isStale", () => true);
  assert.deepEqual(press("button", {}), { shown: [true], sent: { command, value: null } });
  assert.deepEqual(press("symbol", { symbolId: "flow-valve" }), { shown: [true], sent: { command, value: null } });
  assert.deepEqual(press("button", { actuation: "off" }), { shown: [true], sent: { command, value: false } });
  assert.equal(edit.mock.callCount(), 0);
});

test("turning or resizing a symbol keeps its centre, and its automatic line width follows its size", () => {
  const { width, height } = symbolLibrary.get("round-top-valve").size;
  const document = read([{ kind: "asset", asset: "round-top-valve", id: "v", x: 0, y: 0, width, height }]);
  const center = ({ x, y, width: w, height: h }) => [x + w / 2, y + h / 2];
  const turned = patchDocument(document, new Set(["v"]), { rotation: 450 }).widgets[0];
  assert.deepEqual([turned.rotation, turned.width, turned.height], [90, height, width]);
  assert.deepEqual(center(turned), center(document.widgets[0]));
  assert.equal(patchDocument(document, new Set(["v"]), { size: "xl" }).widgets[0].strokeWidth, null);
});

test("stacking moves the selection together and stops at the ends", () => {
  const { widgets } = read(["a", "b", "c", "d"].map((id) => box(id, 0, 0)));
  const order = (ids, move) =>
    reorder(widgets, new Set(ids), move)
      .map((w) => w.id)
      .join("");
  assert.equal(order(["a", "c"], "forward"), "badc");
  assert.equal(order(["b", "d"], "back"), "bdac");
  assert.equal(order(["b"], "backward"), "bacd");
  assert.equal(reorder(widgets, new Set(["d"]), "front"), widgets);
});

test("copies get new ids that still point at each other", () => {
  const document = read(
    [box("a", 0, 0), box("b", 300, 0)],
    [line("main", at("a", "right"), at("b", "left")), line("branch", tap("main", 0.5), at("a", "bottom"))],
  );
  const { widgets, connections } = cloneDocument(document, { x: 20, y: 20 });
  assert.equal(connections[0].from.widgetId, widgets[0].id);
  assert.equal(connections[1].from.connectionId, connections[0].id);
  assert.equal(new Set([...widgets, ...connections, ...document.widgets, ...document.connections].map((item) => item.id)).size, 8);
});

// Lining up and resizing

const snapRect = (x, y, width, height) => ({ rect: { x, y, width, height }, flow: { x: 0.5, y: 0.5 } });

test("a dragged widget snaps to the closest edge or middle within reach", () => {
  const { offset, guides } = snapMove(snapRect(3, 200, 44, 50), [snapRect(0, 0, 100, 100)], [], { x: 4, y: 4 });
  assert.deepEqual(offset, { x: -3, y: 0 });
  assert.deepEqual(guides, [{ axis: "x", position: 0, anchors: [0, 100, 200, 250] }]);
  assert.deepEqual(snapMove(snapRect(3, 200, 44, 50), [snapRect(0, 0, 100, 100)], [], { x: 4, y: 4 }, { lockedAxis: "x" }).offset, { x: 0, y: 0 });
});

test("resizing keeps the opposite edge, or the centre and proportions when asked", () => {
  const origin = { x: 100, y: 100, width: 100, height: 50 };
  const resize = (handle, by, more) =>
    resizeRect(origin, handle, by, { min: { width: 16, height: 16 }, fromCenter: false, keepAspect: false, others: [], reach: 4, ...more }).rect;
  assert.deepEqual(resize({ x: -1, y: 0 }, { x: -20, y: 9 }), { x: 80, y: 100, width: 120, height: 50 });
  assert.deepEqual(resize({ x: -1, y: -1 }, { x: 500, y: 500 }), { x: 184, y: 134, width: 16, height: 16 });
  assert.deepEqual(resize({ x: 1, y: 1 }, { x: 10, y: 0 }, { fromCenter: true }), { x: 90, y: 100, width: 120, height: 50 });
  assert.deepEqual(resize({ x: 1, y: 1 }, { x: 100, y: 0 }, { keepAspect: true }), { x: 100, y: 100, width: 200, height: 100 });
  assert.deepEqual(resize({ x: 1, y: 0 }, { x: 8, y: 0 }, { others: [snapRect(210, 0, 40, 40)] }).width, 110);
});

// Connections

const isOrthogonal = (route) => route.every((p, i) => i === 0 || p.x === route[i - 1].x || p.y === route[i - 1].y);

test("routes run straight when possible and go around widgets that are in the way", () => {
  const connections = [line("c", at("a", "right"), at("b", "left"))];
  const free = layoutOf(read([box("a", 0, 0), box("b", 400, 0)], connections));
  assert.deepEqual(free.routes.get("c"), [
    { x: 100, y: 30 },
    { x: 400, y: 30 },
  ]);

  const { placed, routes } = layoutOf(read([box("a", 0, 0), box("b", 400, 0), box("wall", 200, -50, { height: 160 })], connections));
  assert.ok(isOrthogonal(routes.get("c")));
  for (const { rect } of placed.values()) assert.ok(!lineCrossesRect(routes.get("c"), growRect(rect, -0.5)));
});

test("hand-placed corners are followed until a widget blocks them", () => {
  const waypoints = [
    { x: 250, y: 0 },
    { x: 250, y: 330 },
  ];
  const connections = [line("c", at("a", "right"), at("b", "left"), { waypoints })];
  const parts = [box("a", 0, 0), box("b", 400, 300)];
  const manual = [
    { x: 100, y: 30 },
    { x: 250, y: 30 },
    { x: 250, y: 330 },
    { x: 400, y: 330 },
  ];
  assert.deepEqual(layoutOf(read(parts, connections)).routes.get("c"), manual);
  assert.notDeepEqual(layoutOf(read([...parts, box("wall", 220, 150)], connections)).routes.get("c"), manual);
});

test("a line between two ports in the same place does not crash, also with a corner placed by hand", () => {
  const corner = [{ x: 100, y: 30 }];
  const { routes } = layoutOf(read([box("a", 0, 0), box("b", 50, 30)], [line("c", at("a", "right"), at("b", "top"), { waypoints: corner })]));
  assert.ok(routes.get("c").length > 0);
});

test("lines that each branch from the two before them do not hang the check for loops", () => {
  const lines = Array.from({ length: 60 }, (_, i) =>
    line(`l${i}`, i > 0 ? tap(`l${i - 1}`, 0.5) : at("a", "right"), i > 1 ? tap(`l${i - 2}`, 0.5) : at("b", "left")),
  );
  assert.ok(!hangsFrom("l59", "other", lines));
  assert.ok(hangsFrom("l59", "l0", lines));
});

test("connections that hang from each other in a circle do not hang the router", () => {
  const document = read([box("a", 0, 0)]);
  const [c] = read([box("a", 0, 0), box("b", 200, 0)], [line("c", at("a", "right"), at("b", "left"))]).connections;
  const loop = [
    { ...c, id: "x", to: { connectionId: "y", t: 0.5 } },
    { ...c, id: "y", to: { connectionId: "x", t: 0.5 } },
  ];
  assert.equal(resolveRoutes(loop, placeWidgets(document.widgets)).size, 2);
});

test("a dragged connection end finds ports and lines, but not where it would be invalid", () => {
  const document = read([box("a", 0, 0), box("b", 400, 0), box("c", 0, 300)], [line("main", at("a", "right"), at("b", "left"))]);
  const layout = layoutOf(document);
  const target = (anchor, pointer) =>
    findTarget({
      draft: { anchor, anchorPoint: { x: 50, y: 300 }, pointer, target: null },
      widgets: [...layout.placed.values()],
      connections: document.connections,
      layout,
      otherRoutes: [],
      scale: 1,
      snaps: true,
    })?.end;
  assert.deepEqual(target(at("c", "top"), { x: 455, y: 64 }), at("b", "bottom"));
  assert.deepEqual(target(at("c", "top"), { x: 250, y: 34 }), { connectionId: "main", t: 0.5 });
  assert.equal(target(at("c", "top"), { x: 250, y: 150 }), undefined);
  assert.notDeepEqual(target(at("a", "right"), { x: 398, y: 30 }), at("b", "left"), "the same connection twice");
});

// Symbols

const svg = (body, viewBox = "0 0 40 40") => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">${body}</svg>`;

test("lines that are kept from the previous layout are the same as new ones", () => {
  const connections = [
    line("direct", at("a", "right"), at("b", "left")),
    line("shaped", at("a", "bottom"), at("b", "bottom"), { waypoints: [{ x: 50, y: 300 }, { x: 650, y: 300 }] }),
    line("branch", tap("direct", 0.5), at("c", "top")),
    line("far", at("d", "right"), at("e", "left")),
  ];
  const withBlockAt = (x, y, width) =>
    read([box("a", 0, 0), box("b", 600, 0), box("c", 250, 600), box("d", 0, 2000), box("e", 600, 2000), box("block", x, y, { width })], connections);
  const places = [
    [300, 1000, 100],
    [300, 0, 100],
    [300, 0, 180],
    [280, 270, 100],
    [300, 1000, 100],
    [300, 1990, 100],
  ];
  const layouts = places.map((place) => layoutOf(withBlockAt(...place)).routes);
  for (const [i, place] of places.entries()) {
    layoutOf(read([])); // Forgets the kept lines.
    assert.deepEqual(layouts[i], layoutOf(withBlockAt(...place)).routes, `block at ${place}`);
  }
  assert.notDeepEqual(layouts[1].get("direct"), layouts[0].get("direct"));
  assert.equal(layouts[1].get("far"), layouts[0].get("far"), "a line far away from the change is not worked out again");
});

test("shapes of an SVG are measured with their transforms", () => {
  const { bounds, shapes } = parseSvg(
    svg('<g transform="translate(10 0) scale(2)" stroke="#000" stroke-width="1"><rect x="1" y="1" width="8" height="4" fill="none"/></g>'),
  );
  assert.equal(shapes.length, 1);
  assert.ok(shapes[0].isClosed);
  assert.ok(bounds.x <= 12 && bounds.x + bounds.width >= 28);
});

test("broken or hostile SVG text is rejected or read as far as possible, without hanging", () => {
  assert.equal(parseSvg("not an image"), null);
  assert.equal(parseSvg(svg("<script>alert(1)</script>")), null);
  for (const start of ["<svg><a", "<svg><a ", "<svg>"]) {
    for (const part of [" ", "a", "/", "a=1 ", "<!--", "<title>"]) assert.equal(parseSvg(`${start}${part.repeat(200_000)}>`), null);
  }
  for (const d of ["M 0 0 L 10 10 Z 5", "M 0 0 L 10", "M 0 0 C 1 2 3", "L"]) {
    const drawing = parseSvg(svg(`<path d="${d}" stroke="#000"/>`));
    if (drawing) assert.ok(Object.values(drawing.bounds).every(Number.isFinite), d);
  }
});

test("symbols survive exporting and importing, and get ids that are not taken", () => {
  const symbol = createSymbol({ name: "My Pump", svg: svg('<circle cx="20" cy="20" r="15" stroke="#fff"/>') }, new Set(["my-pump"]));
  assert.equal(symbol.id, "my-pump-2");
  const long = "x".repeat(64);
  assert.equal(createSymbol({ name: long, svg: symbol.svg }, new Set([long, long.slice(0, 60)]))?.id, `${long.slice(0, 60)}-2`);
  assert.deepEqual(readSymbolFile(JSON.parse(saveSymbolFile([symbol]))), [symbol]);
  assert.deepEqual(readSymbolFile({ symbols: [{ id: "../x", name: "x", folder: "x", svg: symbol.svg }] }), []);
});

test("every symbol in the built-in catalog can be read, since unreadable ones are left out without an error", () => {
  assert.deepEqual(
    symbolLibrary.listBuiltIn().map(({ id }) => id),
    catalog.symbols.map(({ id }) => id),
  );
});

test("a user's own symbol is stored in the schematic, so it loads in other browsers", () => {
  const symbol = createSymbol({ name: "Own", svg: svg('<circle cx="20" cy="20" r="15" stroke="#fff"/>') }, new Set());
  assert.equal(symbolLibrary.save([symbol]), false, "there is no browser storage here, which has to be reported");
  const saved = JSON.parse(JSON.stringify(saveDocument({ widgets: [createSymbolWidget(symbol.id, { x: 0, y: 0 })], connections: [] })));
  symbolLibrary.remove(symbol.id);
  assert.equal(createSymbolWidget(symbol.id, { x: 0, y: 0 }), null);
  assert.equal(readDocument(saved).skipped, 0);
});
