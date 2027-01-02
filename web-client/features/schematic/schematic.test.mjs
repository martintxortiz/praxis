import assert from "node:assert/strict";
import { test } from "node:test";
import { channelUnits } from "../channels/units.ts";
import { findTarget } from "./editing/connect.ts";
import { hangsFrom } from "./model/connection.ts";
import { resizeRect, snapMove } from "./editing/snapping.ts";
import { cloneDocument, createSymbolWidget, createWidget, patchDocument, readDocument, reorder, saveDocument } from "./model/document.ts";
import { growRect, lineCrossesRect, rectsIntersect } from "./model/geometry.ts";
import { placeWidgets, portPoint } from "./model/ports.ts";
import { resolveRoutes } from "./routing/routes.ts";
import catalog from "./symbols/catalog.json" with { type: "json" };
import { symbolLibrary } from "./symbols/library.ts";
import { parseSvg } from "./symbols/svg.ts";
import { createSymbol, readSymbolFile, saveSymbolFile } from "./symbols/symbol.ts";
import { levelOf } from "./widgets/box.ts";
import { channelReading } from "./widgets/channel.ts";
import { ChartTime, fixedSpan } from "./widgets/chart-time.ts";
import { clock } from "../timeline/clock.ts";
import { timeline } from "../timeline/timeline.ts";
import { MAX_CURVES, withChannels, withNewCurve } from "./widgets/chart.ts";
import { isolatedSamples, sampleAt } from "./widgets/plot.ts";
import { TIME_STEPS_MS, decimalsOf, fixedRange, markedStep, stableRange } from "./widgets/plot-scale.ts";
import { CanvasView } from "./canvas/canvas-view.ts";
import { ChannelWatch } from "./canvas/channel-watch.ts";
import { controlsOf } from "./canvas/pick.ts";
import { ChannelHistory, channelHistory } from "../channels/history.ts";
import { telemetry } from "../channels/telemetry.ts";
import { WIDGETS, definitionOf, rectOf } from "./widgets/registry.ts";
import { SchematicEditor } from "./editing/editor.ts";
import { hasStaleRing } from "./widgets/source.ts";
import { colorsOn, strokeOf, textOn } from "./widgets/card.ts";
import { MAX_RULES, matchingRule, withNewRule, withRule } from "./widgets/rules.ts";
import { contrastOf } from "../../lib/color.ts";
import { setTheme } from "../../lib/theme.ts";
import { themeColor } from "./model/style.ts";

const box = (id, x, y, more = {}) => ({ kind: "asset", asset: "box", id, x, y, width: 100, height: 60, ...more });
const line = (id, from, to, more = {}) => ({ id, from, to, ...more });
const at = (widgetId, side) => ({ widgetId, side });
const tap = (connectionId, t) => ({ kind: "tap", connectionId, t });
const read = (components, connections = []) => readDocument({ components, connections }).document;
const layoutOf = ({ widgets, connections }) => {
  const placed = placeWidgets(widgets);
  return { placed, routes: resolveRoutes(connections, placed) };
};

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
  assert.equal(levelOf(25, 100, 0), 0.75);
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

test("a stale widget has a ring, but a chart does not, because its line already stops", (t) => {
  let isStale = true;
  t.mock.method(telemetry, "isStale", () => isStale);
  const { widgets } = read([
    { id: "value", channel: "p", x: 0, y: 0 },
    { kind: "chart", id: "chart", x: 0, y: 0, curves: [{ channel: "p" }] },
    { id: "empty", x: 0, y: 0 },
  ]);
  assert.deepEqual(widgets.map(hasStaleRing), [true, false, false]);
  isStale = false;
  assert.deepEqual(widgets.map(hasStaleRing), [false, false, false]);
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
  const { liveLengthsOf } = new ChartTime(() => {});
  channels.update(document.widgets, liveLengthsOf);
  assert.deepEqual([...listening], ["p", "t"]);
  document = patchDocument(document, new Set(["a"]), { curves: [{ channel: "t" }] });
  channels.update(document.widgets, liveLengthsOf);
  assert.deepEqual([...listening], ["t"]);
});

test("a chart keeps any time range, also one that was saved as a text", () => {
  const rangeOf = (timeRange) => read([{ kind: "chart", id: "a", x: 0, y: 0, timeRange, curves: [{ channel: "p" }] }]).widgets[0].timeRange;
  assert.deepEqual(["5s", "15m", "1h", 45, 5400, 1e9, 0, "?", undefined].map(rangeOf), [5, 900, 3600, 45, 5400, 86_400, 1, 60, 60]);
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
  assert.equal(controls(chart([{ channel: "p" }, { channel: "t" }], { showLegend: false })).length, 0);
});

test("the legend stays inside its chart, however many curves there are", () => {
  const curves = Array.from({ length: MAX_CURVES }, (_, i) => ({ channel: `a_long_channel_name_${i}` }));
  for (const [width, height] of [[160, 96], [360, 200], [900, 200]]) {
    const [widget] = read([{ kind: "chart", id: "a", x: 0, y: 0, width, height, curves }]).widgets;
    const cells = controlsOf({ widget, rect: rectOf(widget) }).map(({ rect }) => rect);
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
  assert.deepEqual([13, 97, 113, 203].map(valueAt), [2, 3, 4, 5]);
});

const chartWith = (id, more = {}) =>
  read([{ kind: "chart", id, x: 0, y: 0, timeWindow: "sliding", timeRange: 10, playhead: "right", curves: [{ channel: "p" }], ...more }]).widgets[0];

// Draws one chart like a frame does, and returns the start and the end of what it shows.
function openChartTime(t, chart = chartWith("a"), samples = [[95_000, 1], [100_000, 2]]) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 100_200 });
  t.after(timeline.show());
  t.after(() => timeline.goLive());
  timeline.goLive();
  const loaded = [];
  t.mock.method(channelHistory, "loadInto", async (_history, channel, { start, end }) => void loaded.push([channel, start, end]));
  const histories = new Map();
  const historyAt = (length) => {
    if (!histories.has(length)) histories.set(length, new ChannelHistory(length));
    return histories.get(length);
  };
  for (const length of [10_000, 30_000]) historyAt(length).merge(samples);
  t.mock.method(channelHistory, "get", (_channel, length) => histories.get(length));
  const watched = [];
  const time = new ChartTime(
    () => {},
    timeline,
    () => watched.push(time.liveLengthsOf(chart)),
  );
  const inside = { x: 0, y: 0, width: 100, height: 50 };
  const draw = (pointed = null, w = chart) => {
    time.startFrame(pointed);
    const history = time.historyOf(w, "p");
    const { length, end: chosen } = time.viewOf(w);
    const end = chosen ?? history.now();
    const values = time.valuesOf(w.id) ?? [0, 10];
    time.place(w.id, {
      inside,
      values,
      valueRoom: 0,
      timeAt: (x) => end - length * (1 - x / 100),
      valueAt: (y) => values[1] - (y / 50) * (values[1] - values[0]),
    });
    return [end - length, end];
  };
  draw();
  return { chart, time, draw, loaded, watched, historyAt };
}
const LEFT = { x: 10, y: 10 };
const MIDDLE = { x: 50, y: 10 };

test("zooming a live chart keeps it live, wherever the pointer is, and loads the samples it needs", (t) => {
  const { chart, time, draw, watched, historyAt } = openChartTime(t);
  time.zoom(chart, LEFT, 0.5);
  assert.deepEqual([timeline.isLive, ...draw()], [true, 95_000, 100_000]);
  time.zoom(chart, LEFT, 4);
  assert.deepEqual(draw(), [80_000, 100_000]);
  t.mock.timers.tick(150);
  assert.deepEqual(watched, [[10_000, 20_000]]);
  assert.equal(time.historyOf(chart, "p"), historyAt(10_000), "the old samples stay until the new ones are there");
  historyAt(20_000).merge([[85_000, 1]]);
  assert.equal(time.historyOf(chart, "p"), historyAt(20_000));
  time.zoom(chart, LEFT, 0.0001);
  assert.equal(time.viewOf(chart).length, 1000, "a live chart shows at least one second");
  time.zoom(chart, LEFT, 1e9);
  assert.equal(time.viewOf(chart).length, 86_400_000);
  time.reset(chart);
  assert.deepEqual([time.canReset(chart), ...draw()], [false, 90_150, 100_150]);
});

test("dragging a chart moves its time but never the shown moment, and a cancelled drag puts it back", (t) => {
  const { chart, time, draw } = openChartTime(t);
  const drag = time.pan(chart, MIDDLE);
  drag.move({ x: 70, y: 10 });
  assert.deepEqual([timeline.isLive, ...draw()], [true, 88_000, 98_000]);
  drag.cancel();
  assert.deepEqual([time.canReset(chart), ...draw()], [false, 90_000, 100_000]);
  const other = time.pan(chart, MIDDLE);
  other.move({ x: 70, y: 10 });
  other.move({ x: 20, y: 10 });
  assert.equal(time.viewOf(chart).end, null, "a chart that is moved back to now is live again");
});

test("charts that are synced move together, and the others keep their own time", (t) => {
  const { chart, time, draw } = openChartTime(t);
  const [synced, alone] = [chartWith("b", { timeRange: 60 }), chartWith("c", { hasFixedTime: true })];
  time.pan(chart, MIDDLE).move({ x: 70, y: 10 });
  assert.deepEqual(draw(null, synced), [88_000, 98_000]);
  assert.deepEqual([time.canReset(synced), time.canReset(alone)], [true, false]);
  time.reset(synced);
  assert.equal(time.canReset(chart), false);
});

test("a zoom of a stopped chart keeps the time under the pointer", (t) => {
  const { chart, time, draw } = openChartTime(t);
  timeline.goTo(98_000);
  assert.deepEqual(draw(), [88_000, 98_000]);
  time.zoom(chart, MIDDLE, 0.5);
  assert.deepEqual(draw({ id: "a", point: MIDDLE }), [90_500, 95_500]);
  assert.deepEqual([time.cursor, timeline.pointed, timeline.at], [93_000, 93_000, 98_000]);
});

test("values zoom around the pointer, and then move with a drag", (t) => {
  const { chart, time, draw } = openChartTime(t);
  time.zoomValues(chart, { x: 0, y: 25 }, 0.5);
  assert.deepEqual(time.valuesOf("a"), [2.5, 7.5]);
  draw();
  time.pan(chart, { x: 50, y: 25 }).move({ x: 50, y: 35 });
  assert.deepEqual(time.valuesOf("a"), [3.5, 8.5]);
  time.reset(chart);
  assert.equal(time.valuesOf("a"), null);
});

test("the zoom tool shows the marked box and then turns itself off, but a box without a size does nothing", (t) => {
  const { chart, time, draw } = openChartTime(t);
  time.useTool({ id: "a", kind: "zoom" });
  const click = time.zoomToBox(chart, MIDDLE);
  click.move({ x: 51, y: 11 });
  click.drop();
  assert.deepEqual([time.toolOf("a"), time.canReset(chart), time.box], ["zoom", false, null]);
  const box = time.zoomToBox(chart, { x: 60, y: 40 });
  box.move({ x: 20, y: 10 });
  assert.deepEqual(time.box.to, { x: 20, y: 10 });
  box.drop();
  assert.deepEqual([time.toolOf("a"), time.valuesOf("a"), ...draw()], [null, [2, 8], 92_000, 96_000]);
  assert.equal(timeline.isLive, true);
});

test("a click chooses the moment that everything shows", (t) => {
  const { time, draw } = openChartTime(t);
  time.seek("a", MIDDLE);
  assert.equal(timeline.at, 95_000);
  time.seek("a", { x: 500, y: 10 });
  assert.equal(timeline.at, 95_000, "outside the plot there is no time");
  assert.deepEqual(draw(), [85_000, 95_000]);
});

test("a sliding chart keeps the shown moment in its middle or at its right edge", (t) => {
  const { draw } = openChartTime(t);
  timeline.goTo(50_000);
  assert.deepEqual(draw(), [40_000, 50_000]);
  assert.deepEqual(draw(null, chartWith("a", { playhead: "center" })), [45_000, 55_000]);
  timeline.goLive();
  assert.deepEqual(draw(null, chartWith("a", { playhead: "center" })), [90_000, 100_000], "nothing is later than now");
});

test("an automatic chart shows the last 30 seconds, stays during a pause, and shows a whole recording", (t) => {
  const { draw } = openChartTime(t, chartWith("a", { timeWindow: "automatic" }));
  assert.deepEqual(draw(), [70_000, 100_000]);
  timeline.goTo(95_000);
  assert.deepEqual(draw(), [70_000, 100_000], "the line moves, not the chart");
  timeline.goTo(60_000);
  assert.deepEqual(draw(), [60_000, 90_000], "it moves only as far as needed to show the moment");
  timeline.setRange(20_000, 80_000);
  assert.deepEqual(draw(), [20_000, 80_000]);
  timeline.goLive();
  assert.deepEqual(draw(), [70_000, 100_000]);
});

test("a chart that was moved away from a replay waits there until another moment is chosen", (t) => {
  const { chart, time, draw } = openChartTime(t, chartWith("a", { timeWindow: "automatic" }));
  timeline.goTo(60_000);
  draw();
  time.pan(chart, MIDDLE).move({ x: 100, y: 10 });
  const moved = draw();
  assert.deepEqual(moved, [55_000 - 10_000, 85_000 - 10_000]);
  time.pan(chart, MIDDLE).move({ x: 100, y: 10 });
  const away = draw();
  assert.deepEqual(away, [30_000, 60_000]);
  timeline.play();
  timeline.advance(1000);
  assert.deepEqual(draw(), [31_000, 61_000], "the line at the edge takes the chart along");
  time.pan(chart, MIDDLE).move({ x: 100, y: 10 });
  assert.deepEqual(draw(), [16_000, 46_000]);
  timeline.advance(1000);
  assert.deepEqual(draw(), [16_000, 46_000]);
  timeline.goTo(70_000);
  assert.deepEqual(draw(), [40_000, 70_000]);
});

test("a channel details chart keeps live samples during workspace replay, and uses the clock of the app", (t) => {
  const { chart, draw, historyAt } = openChartTime(t);
  const details = new ChartTime(() => {});
  timeline.goTo(97_000);
  clock.choose("mission", 96_000);
  t.after(() => clock.choose("utc"));
  assert.deepEqual(draw(), [87_000, 97_000]);
  assert.equal(details.historyOf(chart, "p"), historyAt(10_000));
  assert.deepEqual([details.isLive, details.clock.mode], [true, "mission"]);
  details.reset(chart);
  assert.equal(timeline.at, 97_000);
});

test("a chart keeps its picture while a scrub loads, and then shows the newest time that is loaded", async (t) => {
  const { chart, time, draw } = openChartTime(t);
  const answers = [];
  t.mock.method(channelHistory, "loadInto", () => new Promise((resolve) => answers.push(resolve)));
  const settle = async () => {
    for (const answer of answers.splice(0)) answer();
    await new Promise(setImmediate);
  };
  const loadedEnd = () => {
    draw();
    return time.historyOf(chart, "p").now();
  };
  timeline.goTo(20_000);
  assert.equal(loadedEnd(), 100_000);
  timeline.goTo(40_000);
  assert.equal(loadedEnd(), 100_000);
  await settle();
  timeline.goTo(60_000);
  assert.equal(loadedEnd(), 20_000);
  await settle();
  await settle();
  assert.equal(loadedEnd(), 60_000);
});

test("live charts end at the same time, unless the clock of a device is far off", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 100_000 });
  const historyOf = (ahead) => {
    const history = new ChannelHistory(10_000);
    if (ahead !== null) history.add(100_000 + ahead, 1);
    return [history];
  };
  const charts = [0, 300, null, 60_000].map(historyOf);
  const time = new ChartTime(() => {});
  const draw = () => {
    time.startFrame(null);
    return charts.map((histories) => {
      t.mock.timers.tick(1);
      return time.endOf(histories);
    });
  };
  draw();
  assert.deepEqual(draw(), [100_104, 100_104, 100_104, 159_804]);
});

test("charts leave the same room for their values, and draw again when one needs more", () => {
  let redraws = 0;
  const time = new ChartTime(() => redraws++);
  const draw = (...lengths) => {
    time.startFrame(null);
    lengths.forEach((valueRoom, i) => time.place(`${i}`, { valueRoom }));
    return [time.valueRoom, redraws];
  };
  assert.deepEqual(draw(4, 7), [0, 2]);
  assert.deepEqual(draw(4, 7), [7, 2]);
  assert.deepEqual(draw(4, 5), [7, 2]);
  assert.deepEqual(draw(4, 5), [5, 2]);
});

test("a chart that is shorter than the step of its marks uses a smaller step", () => {
  const minutes = (step, range) => markedStep(step * 60_000, range * 60_000, TIME_STEPS_MS) / 60_000;
  assert.deepEqual([minutes(5, 3.4), minutes(5, 5), minutes(1, 60), minutes(60, 50)], [2, 5, 1, 60]);
  assert.equal(markedStep(1000, 900, TIME_STEPS_MS), 1000);
});

test("a chart marks no time that a chart with more room for its times leaves out", () => {
  TIME_STEPS_MS.slice(1).forEach((step, i) => assert.equal(step % TIME_STEPS_MS[i], 0, `${step}`));
});

test("measuring gives the times in order, and stays inside the chart", () => {
  const time = new ChartTime(() => {});
  time.place("a", { inside: { x: 10, y: 0, width: 100, height: 50 }, timeAt: (x) => x * 10 });
  assert.equal(time.measure("a", { x: 5, y: 5 }), null);
  const measure = time.measure("a", { x: 60, y: 5 });
  measure(30);
  assert.deepEqual(time.measured, { start: 300, end: 600 });
  measure(999);
  assert.deepEqual(time.measured, { start: 600, end: 1100 });
  time.stopMeasuring();
  assert.equal(time.measured, null);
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
  let stale = true;
  t.mock.method(telemetry, "latest", (channel) => (channel === "lamp_on_state" ? reported : undefined));
  t.mock.method(telemetry, "isStale", () => stale);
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

  assert.deepEqual(press("toggle", {}), { shown: [undefined, undefined], sent: { command, value: true } });
  assert.deepEqual(press("button", {}), { shown: [undefined], sent: { command, value: null } });
  assert.deepEqual(press("symbol", { symbolId: "flow-valve" }), { shown: [undefined], sent: { command, value: null } });
  reported = false;
  stale = false;
  assert.deepEqual(press("toggle", {}), { shown: [false, true], sent: { command, value: true } });
  assert.deepEqual(press("button", {}), { shown: [false], sent: { command, value: true } });
  assert.deepEqual(press("symbol", { symbolId: "flow-valve" }), { shown: [false], sent: { command, value: true } });
  reported = true;
  assert.deepEqual(press("toggle", {}, 1), { shown: [true, false], sent: { command, value: false } });
  assert.deepEqual(press("button", {}), { shown: [true], sent: { command, value: false } });
  assert.deepEqual(press("symbol", { symbolId: "flow-valve" }), { shown: [true], sent: { command, value: false } });
  assert.deepEqual(press("button", { actuation: "on" }), { shown: [true], sent: { command, value: true } });
  assert.deepEqual(press("button", { actuation: "off" }), { shown: [true], sent: { command, value: false } });

  stale = true;
  assert.deepEqual(press("button", {}), { shown: [true], sent: { command, value: null } });
  assert.deepEqual(press("symbol", { symbolId: "flow-valve" }), { shown: [true], sent: { command, value: null } });
  assert.deepEqual(press("button", { actuation: "off" }), { shown: [true], sent: { command, value: false } });
  assert.equal(edit.mock.callCount(), 0);
});

test("turning a symbol keeps its pipe crossing in place, and its automatic line width follows its size", () => {
  const { width, height } = symbolLibrary.get("round-top-valve").size;
  const document = read([{ kind: "asset", asset: "round-top-valve", id: "v", x: 0, y: 0, width, height }]);
  const before = document.widgets[0];
  const turned = patchDocument(document, new Set(["v"]), { rotation: 450 }).widgets[0];
  assert.deepEqual([turned.rotation, turned.width, turned.height], [90, height, width]);
  const beforeCrossing = { x: portPoint({ widget: before, rect: rectOf(before) }, { side: "top" }).x, y: portPoint({ widget: before, rect: rectOf(before) }, { side: "left" }).y };
  const afterCrossing = { x: portPoint({ widget: turned, rect: rectOf(turned) }, { side: "top" }).x, y: portPoint({ widget: turned, rect: rectOf(turned) }, { side: "left" }).y };
  assert.ok(Math.abs(afterCrossing.x - beforeCrossing.x) <= 0.6 && Math.abs(afterCrossing.y - beforeCrossing.y) <= 0.6);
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
      snapping: "guides",
    })?.end;
  assert.deepEqual(target(at("c", "top"), { x: 455, y: 64 }), at("b", "bottom"));
  assert.deepEqual(target(at("c", "top"), { x: 250, y: 34 }), { connectionId: "main", t: 0.5 });
  assert.equal(target(at("c", "top"), { x: 250, y: 150 }), undefined);
  assert.notDeepEqual(target(at("a", "right"), { x: 398, y: 30 }), at("b", "left"), "the same connection twice");
});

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
    layoutOf(read([]));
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

const rule = (test, limit, more = {}) => ({ test, limit, text: "", textColor: null, fillColor: null, strokeColor: null, levelColor: null, ...more });

test("the narrowest rule that matches a value is used, in whatever order the rules were added", () => {
  const [high, critical, low, exact] = [rule("above", "80"), rule("above", "100"), rule("below", "10"), rule("equal", "90")];
  for (const rules of [
    [high, critical, low, exact],
    [exact, low, critical, high],
  ]) {
    const used = [120, 100, 95, 90, 80, 10, 9.9].map((value) => matchingRule(rules, value));
    assert.deepEqual(used, [critical, high, high, exact, undefined, undefined, low]);
  }
});

test("a rule compares texts and switches without case, and never matches what it cannot compare", () => {
  const on = rule("equal", "true");
  const armed = rule("equal", " Armed ");
  assert.equal(matchingRule([on, armed], true), on);
  assert.equal(matchingRule([on, armed], "ARMED"), armed);
  assert.equal(matchingRule([rule("equal", "1,5")], 1.5)?.limit, "1,5");
  for (const value of [undefined, null, NaN, false, "", "80"]) assert.equal(matchingRule([on, armed, rule("above", "0")], value), undefined);
  for (const test of ["above", "below", "equal"]) assert.equal(matchingRule([rule(test, ""), rule(test, "high")], 0), undefined);
  // The channel had numbers when this rule was made. A switch and a text have no order, so only their text counts.
  const old = rule("above", "TRUE");
  assert.equal(matchingRule([old], true), old);
});

test("a rule changes only the colors it has, and a widget without a matching rule stays the same", (t) => {
  let value = 5;
  t.mock.method(telemetry, "latest", () => value);
  const widget = createWidget("channel", { x: 0, y: 0 }, { channel: "p", fillColor: "#112233", rules: [rule("above", "10", { fillColor: "#ff0000" })] });
  assert.equal(withRule(widget), widget);
  value = 11;
  const { fillColor, strokeColor, textColor } = withRule(widget);
  assert.deepEqual([fillColor, strokeColor, textColor], ["#ff0000", widget.strokeColor, null]);
  assert.equal(withRule({ ...widget, channel: "" }).fillColor, "#112233");
});

test("a label stays static and ignores any channel or rules", () => {
  const [label] = read([{ kind: "label", id: "l", label: "LOX", x: 0, y: 0, channel: "p", rules: [rule("above", "10", { text: "HIGH" })] }]).widgets;
  assert.equal("channel" in label, false);
  assert.equal("rules" in label, false);
  assert.equal(label.label, "LOX");
});

test("rules are saved, and the last one can be removed", () => {
  const rules = [rule("equal", "TRUE", { text: "OPEN", fillColor: "#4caf50" })];
  for (const kind of ["channel", "button", "toggle", "box"]) {
    const widget = createWidget(kind, { x: 0, y: 0 }, { channel: "valve", rules });
    const { document } = readDocument(JSON.parse(JSON.stringify(saveDocument({ widgets: [widget], connections: [] }))));
    assert.deepEqual(document.widgets[0].rules, rules);
    const { widgets } = patchDocument(document, new Set([widget.id]), { rules: [] });
    assert.deepEqual(widgets[0].rules, []);
  }
});

test("a value or button has room for the longest text of its rules, so that it keeps its width when the value changes", (t) => {
  let value = true;
  t.mock.method(telemetry, "latest", () => value);
  const rules = [rule("equal", "TRUE", { text: "PRESSURIZED TO FLIGHT" }), rule("equal", "FALSE", { text: "SAFE" })];
  for (const kind of ["button", "channel"]) {
    const widget = createWidget(kind, { x: 0, y: 0 }, { channel: `room_${kind}`, rules });
    value = true;
    const { width } = rectOf(widget);
    value = false;
    assert.equal(rectOf(widget).width, width);
    assert.ok(width > rectOf({ ...widget, rules: [] }).width);
  }
});

test("the first rules of a switch are its two states, and a number starts with a limit", () => {
  const states = withNewRule(withNewRule([], "bool"), "bool");
  assert.deepEqual(
    states.map(({ test, limit, fillColor }) => [test, limit, fillColor]),
    [
      ["equal", "TRUE", "#4caf50"],
      ["equal", "FALSE", "#f84d4d"],
    ],
  );
  assert.deepEqual([withNewRule([], "float")[0].test, withNewRule([], "float")[0].limit], ["above", "0"]);
  const texts = withNewRule(withNewRule([], "str", "ARMED"), "str", "ARMED");
  assert.deepEqual(
    texts.map(({ limit }) => limit),
    ["ARMED", ""],
  );
  const full = Array.from({ length: MAX_RULES }, () => rule("above", "1"));
  assert.equal(withNewRule(full, "float"), full);
});

test("text on a fill is dark when the fill is light, and light when it is dark", () => {
  assert.equal(colorsOn("#facc15").text, "#000000");
  assert.equal(colorsOn("#ffffff").text, "#000000");
  assert.equal(colorsOn("#112233").text, "#ffffff");
  assert.equal(colorsOn("#ffffff20").text, "#f5f5f5", "the background of the theme shows through");
});

test("each theme draws the default colors as its own, and keeps the picked ones visible", (t) => {
  t.after(() => setTheme("dark"));
  const card = "#1e1e1e";
  const stroke = (strokeColor, fillColor = card) => strokeOf({ strokeColor, fillColor });
  assert.equal(stroke("#ffffff"), "#ffffff");
  assert.equal(stroke("#facc15"), "#facc15");
  assert.equal(textOn("#ffffff", card), "#ffffff");

  setTheme("light");
  assert.equal(stroke("#ffffff"), "#000000", "the default line");
  assert.equal(stroke(card), "#eeeeee", "a stroke in the color of the card stays hidden");
  assert.ok(contrastOf(stroke("#facc15"), "#ffffff") >= 3);
  assert.equal(textOn("#ffffff", card), "#000000", "white is the strongest color of a dark theme, and black of a light one");
  assert.ok(contrastOf(textOn("#facc15", card), "#eeeeee") >= 4.5);
  assert.equal(textOn("#ffffff", "#f84d4d"), "#ffffff", "both colors were picked");
  assert.equal(textOn(null, "#112233"), "#ffffff");
  assert.equal(themeColor(card, card), "#eeeeee");
  assert.equal(themeColor("#facc15", card), "#facc15");
});

test("a chart with a fixed window listens only while its end is not reached", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 100_000 });
  const listening = [];
  t.mock.method(channelHistory, "subscribe", (channel, range) => void listening.push([channel, range]));
  const fixed = (id, startTime, endTime) => ({ kind: "chart", id, x: 0, y: 0, timeWindow: "fixed", startTime, endTime, curves: [{ channel: id }] });
  const { widgets } = read([fixed("over", 20_000, 60_000), fixed("open", 90_000, 150_000), fixed("swapped", 150_000, 90_000)]);
  new ChannelWatch(() => {}).update(widgets, new ChartTime(() => {}).liveLengthsOf);
  assert.deepEqual(listening, [["open", 65_000], ["swapped", 65_000]]);
  assert.deepEqual(fixedSpan(widgets[2]), { start: 90_000, end: 150_000 });
  assert.equal(fixedSpan(read([{ kind: "chart", id: "a", x: 0, y: 0 }]).widgets[0]), null, "charts are automatic unless they say otherwise");
});

test("a fixed chart stays at its own time, whatever the timeline shows", async (t) => {
  const chart = chartWith("a", { timeWindow: "fixed", startTime: 10_000, endTime: 20_000 });
  const { time, draw, loaded } = openChartTime(t, chart);
  await new Promise(setImmediate);
  assert.deepEqual([draw(), loaded.length], [[10_000, 20_000], 1]);
  timeline.goTo(90_000);
  assert.deepEqual(draw(), [10_000, 20_000]);
  time.pan(chart, MIDDLE).move({ x: 60, y: 10 });
  assert.deepEqual(draw(), [9000, 19_000]);
  timeline.goLive();
  assert.deepEqual(draw(), [9000, 19_000], "going live does not move it either");
  time.reset(chart);
  assert.deepEqual(draw(), [10_000, 20_000]);
});

test("a chart that was saved before it could be automatic keeps its time range and limits", () => {
  const load = (more) => read([{ kind: "chart", id: "a", x: 0, y: 0, ...more }]).widgets[0];
  const old = load({ timeRange: 300, valueScale: "fixed", minValue: 5, maxValue: 50 });
  assert.deepEqual([old.timeWindow, old.timeRange, old.yMin, old.yMax], ["sliding", 300, 5, 50]);
  const { timeWindow, yMin, yMax } = load({});
  assert.deepEqual([timeWindow, yMin, yMax], ["automatic", null, null]);
  assert.deepEqual([load({ yMin: 0 }).yMin, load({ yMin: "x" }).yMin], [0, null]);
});

test("receiving a schematic update compares RFC 3339 timestamps numerically, not as strings", () => {
  const initial = { saveId: "s1", components: [box("a", 0, 0)] };
  const newer = { saveId: "s2", components: [box("a", 120, 0)] };
  const editor = new SchematicEditor({ content: initial, updatedAt: "2026-01-01T12:00:00Z" }, async () => ({ ok: true }));
  editor.receive({ content: newer, updatedAt: "2026-01-01T12:00:00.123456Z" });
  assert.equal(editor.getState().document.widgets[0].x, 120);
  editor.receive({ content: initial, updatedAt: "2026-01-01T12:00:00Z" });
  assert.equal(editor.getState().document.widgets[0].x, 120);
});

test("live samples increment ChannelHistory.version so open fixed and long-range plots redraw", () => {
  const history = new ChannelHistory(60_000);
  const start = history.version;
  history.add(1000, 1.5);
  assert.ok(history.version > start);
  const afterAdd = history.version;
  history.addPeaks([[2000, 3.0]]);
  assert.ok(history.version > afterAdd);
  const afterPeaks = history.version;
  history.interrupt();
  assert.ok(history.version > afterPeaks);
});

test("SVG parser handles compact arc flags and rejects scripts and event handlers", () => {
  const arc = parseSvg('<svg viewBox="0 0 20 20"><path d="M0 0 A5 5 0 1010 0" stroke="#fff" fill="none"/></svg>');
  assert.ok(arc);
  assert.ok(Number.isFinite(arc.bounds.x) && Number.isFinite(arc.bounds.width) && arc.bounds.width >= 10);
  assert.equal(parseSvg('<svg onload="alert(1)"><circle cx="5" cy="5" r="4" stroke="#fff"/></svg>'), null);
  assert.equal(parseSvg('<svg><script>alert(1)</script><circle cx="5" cy="5" r="4" stroke="#fff"/></svg>'), null);
});
