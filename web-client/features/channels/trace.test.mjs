import assert from "node:assert/strict";
import { test } from "node:test";
import { readTrace, TraceWindow } from "./trace.ts";

const trace = (samples, times = {}) => readTrace({ device: 1000000001, samples, inDevice: 1, toApi: 2, inApi: 3, toViewer: 4, clock: 0, ...times });

test("shows the average latency and the rate of the last second", () => {
  const window = new TraceWindow();
  assert.deepEqual([window.read().total, window.read().rate], [null, null]);
  window.add(0, trace(10, { inApi: 1000 }), 0);
  for (let i = 1; i <= 20; i++) window.add(i * 100, trace(10 + i * 5, { inApi: i % 2 ? 2 : 4 }), i * 100);
  const { inApi, total, rate } = window.read();
  assert.ok(Math.abs(inApi - 3) < 0.2, `${inApi}`);
  assert.ok(Math.abs(total - inApi - 7) < 1e-9);
  assert.equal(rate, 50);
});

test("a slow channel has a rate, and the same reading counts once", () => {
  const window = new TraceWindow();
  for (const time of [0, 4000, 8000]) for (let i = 0; i < 2; i++) window.add(time, trace(time / 4000), time);
  assert.equal(window.read().rate, 0.25);
});

test("there is no total while a part is unknown, and a restarted API starts again", () => {
  const window = new TraceWindow();
  window.add(0, trace(100), 0);
  window.add(1, trace(1, { toApi: null }), 1);
  const { inDevice, toApi, total, rate } = window.read();
  assert.deepEqual([inDevice, toApi, total, rate], [1, null, null, null]);
  assert.equal(readTrace({ samples: "1" }), undefined);
});
