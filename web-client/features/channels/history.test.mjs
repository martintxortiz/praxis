import assert from "node:assert/strict";
import { test } from "node:test";
import { ChannelHistory, channelHistory, readSamples } from "./history.ts";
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

test("the time follows the clock of the device without shaking, and old samples are forgotten except the last one before the start", (t) => {
  at(t, 1000);
  const history = new ChannelHistory(100);
  history.add(5000, 1);
  const start = history.now();
  history.add(5020, 1); // arrives together with the previous one
  assert.equal(history.now(), start + 1);
  history.add(5100, 1);
  t.mock.timers.setTime(1350);
  history.forgetOld();
  assert.deepEqual(history.times, [5020, 5100]);
  t.mock.timers.setTime(9000);
  history.forgetOld();
  assert.deepEqual(history.times, [5100]);
  history.add(90_000, 1); // the clock was set, which is followed at once
  assert.equal(history.now(), 90_000 - 200);
});

test("many samples in a short time are thinned out, but never the peaks", (t) => {
  at(t, 1000);
  const history = new ChannelHistory(400_000); // steps of a second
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
  history.add(700, 7); // the clock of the device was set back
  assert.deepEqual(samplesOf(history), [[700, 7]]);
});

test("recorded values that cannot be loaded are reported, and an empty answer is not", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const sockets = [];
  globalThis.WebSocket = class {
    constructor() {
      sockets.push(this);
    }
    send() {}
    close() {}
  };
  const answers = [Response.json([]), new Response(null, { status: 502 })];
  t.mock.method(globalThis, "fetch", async () => answers.shift());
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
});
