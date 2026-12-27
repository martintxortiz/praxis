import assert from "node:assert/strict";
import { test } from "node:test";
import { overflowAnimation } from "./marquee.ts";

test("text that fits within one pixel does not animate", () => {
  assert.equal(overflowAnimation(100, 120), null);
  assert.equal(overflowAnimation(100, 100), null);
  assert.equal(overflowAnimation(101, 100), null);
});

test("hidden text pans left to reveal the end, pauses, and returns to the start", () => {
  const short = overflowAnimation(105, 100);
  assert.ok(short);
  assert.equal(short.shift, 7);
  // Short overflow respects the minimum travel duration plus both end pauses.
  assert.equal(short.duration, 450 * 2 + 900 * 2);

  const long = overflowAnimation(280, 100);
  assert.ok(long);
  assert.equal(long.shift, 182);
  assert.ok(long.duration > short.duration);

  const offsets = long.keyframes.map((frame) => frame.offset);
  assert.equal(offsets[0], 0);
  assert.equal(offsets.at(-1), 1);
  for (let i = 1; i < offsets.length; i++) assert.ok(offsets[i] > offsets[i - 1]);

  assert.equal(long.keyframes[0].transform, "translateX(0)");
  assert.equal(long.keyframes[1].transform, "translateX(-182px)");
  assert.equal(long.keyframes[2].transform, "translateX(-182px)");
  assert.equal(long.keyframes[3].transform, "translateX(0)");
  assert.equal(long.keyframes[4].transform, "translateX(0)");
});
