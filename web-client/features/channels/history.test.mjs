import assert from "node:assert/strict";
import { test } from "node:test";
import { ChannelHistory, channelHistory, readSamples } from "./history.ts";
import { timeline } from "../timeline/timeline.ts";
import { telemetry } from "./telemetry.ts";

const samplesOf = ({ times, values }) => times.map((time, i) => [time, values[i]]);
const at = (t, now) => t.mock.timers.enable({ apis: ["Date"], now });

test("recorded samples are continued with the live ones, without repeating any", (t) => {
  at(t, 1000);
  const history = new ChannelHistory(1000);
  for (const time of [900, 950, 1000]) history.add(time, time);
  history.merge(readSamples([{ time: new Date(950).toISOString(), value: 95 }, { time: new Date(500).toISOString(), value: true }, { time: "?" }]));
  assert.deepEqual(samplesOf(history), [
    [500, 1],
    [950, 95],
    [1000, 1000],
  ]);
});

test("the extremes are those of the time range", (t) => {
  at(t, 2000);
  const history = new ChannelHistory(1000);
  assert.equal(history.extremes(), null);
  for (const [time, value] of [[500, 99], [1500, 3], [1600, -2], [1700, 1]]) history.addPeaks([[time, value]]);
  history.interrupt();
  assert.deepEqual(history.extremes(), [-2, 3]);
  // A stopped history also holds samples from after its end, which the chart does not show.
  assert.deepEqual(history.stoppedCopy({ start: 1000, end: 1550 }).extremes(), [3, 3]);
});

test("extremes handle large sample arrays without stack overflow", (t) => {
  at(t, 300_000);
  const history = new ChannelHistory(300_000);
  history.times = Array.from({ length: 150_000 }, (_, i) => i + 1);
  history.values = Array.from({ length: 150_000 }, (_, i) => (i === 123_456 ? -42 : i === 77_777 ? 999 : i % 10));
  assert.deepEqual(history.extremes(), [-42, 999]);
});

test("a stopped copy keeps its time and takes recorded samples up to the end that was asked for", (t) => {
  at(t, 1000);
  const live = new ChannelHistory(1000);
  for (const time of [700, 800, 900]) live.add(time, time);
  const stopped = live.stoppedCopy({ start: 700, end: 800 });
  t.mock.timers.setTime(5000);
  live.add(1000, 1);
  assert.deepEqual([stopped.now(), stopped.range, stopped.hasClock], [800, 100, true]);
  stopped.merge([[650, 65], [750, 75]], 850);
  assert.deepEqual(samplesOf(stopped), [
    [650, 65],
    [750, 75],
    [800, 800],
  ]);
  assert.equal(live.times.length, 4);
});

test("the time follows the clock of the device without shaking, and old samples are forgotten except the last one before the start", (t) => {
  at(t, 1000);
  const history = new ChannelHistory(100);
  history.add(5000, 1);
  const start = history.now();
  history.add(5020, 1);
  assert.equal(history.now(), start + 1);
  history.add(5100, 1);
  t.mock.timers.setTime(1350);
  history.forgetOld();
  assert.deepEqual(history.times, [5020, 5100]);
  t.mock.timers.setTime(9000);
  history.forgetOld();
  assert.deepEqual(history.times, [5100]);
  history.add(90_000, 1);
  assert.equal(history.now(), 90_000 - 200);
});

test("many samples in a short time are thinned out, but never the peaks", (t) => {
  at(t, 1000);
  const history = new ChannelHistory(400_000);
  [5, 9, 4, 6, 1, 7, 5].forEach((value, i) => history.add(1000 + i, value));
  assert.deepEqual(samplesOf(history), [
    [1001, 9],
    [1004, 1],
    [1006, 5],
  ]);
  history.add(2000, 3);
  assert.equal(history.times.length, 4);
  const clock = history.now();
  history.addPeaks([
    [4400, 99],
    [4450, null],
    [4460, -99],
  ]);
  assert.equal(history.now(), clock);
  history.add(4500, 3);
  assert.deepEqual(samplesOf(history).slice(-3), [
    [4400, 99],
    [4460, -99],
    [4500, 3],
  ]);
});

test("a lost value interrupts the line, unless the same value turns out to be still there", (t) => {
  at(t, 1000);
  const history = new ChannelHistory(1000);
  history.interrupt();
  history.add(1000, 5);
  history.interrupt();
  history.interrupt();
  assert.deepEqual(samplesOf(history), [
    [1000, 5],
    [1001, null],
  ]);
  history.add(1000, 5);
  assert.deepEqual(samplesOf(history), [[1000, 5]]);
  history.add(700, 7);
  assert.deepEqual(samplesOf(history), [[700, 7]]);
});

test("shared channel history reports load failures and advances live charts during workspace replay", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const sockets = [];
  globalThis.WebSocket = class {
    constructor() {
      sockets.push(this);
    }
    send() {}
    close() {}
  };
  let now = 1000;
  t.mock.method(performance, "now", () => now);
  const advance = (ms) => {
    now += ms;
    t.mock.timers.tick(ms);
  };
  const answers = [Response.json([]), new Response(null, { status: 502 })];
  t.mock.method(globalThis, "fetch", async () => answers.shift() ?? Response.json([]));
  let failures = 0;
  const stopFailures = channelHistory.onFailure(() => failures++);
  telemetry.setUrl("ws://api");
  const stopFirst = channelHistory.subscribe("a", 1000, () => {});
  sockets[0].onopen();
  await new Promise(setImmediate);
  assert.equal(failures, 0);
  const stopSecond = channelHistory.subscribe("b", 1000, () => {});
  await new Promise(setImmediate);
  assert.equal(failures, 1);
  stopFirst();
  stopSecond();
  stopFailures();

  let first = 0;
  let second = 0;
  const stopA = channelHistory.subscribe("aligned_a", 60_000, () => first++);
  await new Promise(setImmediate);
  advance(7);
  const stopB = channelHistory.subscribe("aligned_b", 60_000, () => second++);
  await new Promise(setImmediate);
  const loaded = [first, second];
  // The live chart in channel details must receive both samples and timer ticks during workspace replay.
  t.after(timeline.show());
  timeline.pause();
  timeline.play();
  // A live sample on aligned_a at 1015 avoids a redundant timer notify at 1020.
  advance(8);
  sockets[0].onmessage({ data: JSON.stringify({ values: { aligned_a: 4 } }) });
  assert.deepEqual([first, second], [loaded[0] + 1, loaded[1]]);
  advance(5);
  assert.deepEqual([first, second], [loaded[0] + 1, loaded[1]]);
  // After one full 60 ms interval with no new samples, both timers fire together at 1080.
  advance(60);
  assert.deepEqual([first, second], [loaded[0] + 2, loaded[1] + 1]);
  stopA();
  stopB();
});
