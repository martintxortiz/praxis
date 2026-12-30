import assert from "node:assert/strict";
import { test } from "node:test";
import { countActive, formatAgo, formatEventTime, grouped, inOrder, readEvents, systemsOf } from "./event.ts";

const raw = (id, level, start, end, system = "Praxis") => ({ id, system, level, text: id, start, end });

test("only valid events are read, and an unknown level is never hidden", () => {
  const events = readEvents([raw("a", "info", 1, 1), raw("b", "fatal", 1, null), raw("c", "info", "1", 1), { id: "d" }, null]);
  assert.deepEqual(
    events.map(({ id, level }) => [id, level]),
    [
      ["a", "info"],
      ["b", "critical"],
    ],
  );
  assert.deepEqual(readEvents("events"), []);
  assert.deepEqual(readEvents([raw("late", "info", 1e16, null), raw("later", "info", 1, 1e16)]), [], "no date can show these");
  assert.equal(readEvents([raw("a", "info", 1, 1), raw("a", "info", 2, 2)]).length, 1);
});

test("an event has the ID of its device, if it is about one", () => {
  const events = readEvents([
    { ...raw("a", "info", 1, 1), device: "1000000001" },
    { ...raw("b", "info", 1, 1), device: null },
  ]);
  assert.deepEqual(
    events.map(({ device }) => device),
    ["1000000001", ""],
  );
});

test("active alerts come first and are the only ones that count", () => {
  const events = readEvents([
    raw("old critical", "critical", 1, null),
    raw("over", "critical", 2, 9),
    raw("warning", "warning", 3, null, "Propulsion"),
    raw("info", "info", 4, 4),
    raw("running", "info", 0, null),
  ]);
  assert.deepEqual(
    inOrder(events).map(({ id }) => id),
    ["old critical", "warning", "running", "info", "over"],
  );
  assert.deepEqual(countActive(events), [
    { level: "critical", count: 1 },
    { level: "warning", count: 1 },
  ]);
  assert.deepEqual(systemsOf(["Avionics", "Propulsion"], events), ["Praxis", "Avionics", "Propulsion"]);
  assert.deepEqual(systemsOf([], []), ["Praxis"]);
});

test("what happens again and again is one row, with its first and last start", () => {
  const events = readEvents([
    raw("a", "critical", 10, 20),
    { ...raw("b", "critical", 30, null), text: "a" },
    { ...raw("late", "critical", 5, 6), text: "a" },
    { ...raw("other device", "critical", 40, 50), text: "a", device: "1000000001" },
  ]);
  assert.deepEqual(
    grouped(events).map(({ id, firstStart, start, end }) => [id, firstStart, start, end]),
    [
      ["b", 5, 30, null],
      ["other device", 40, 40, 50],
    ],
  );
});

test("times follow the clock of the app, with the day and the date", () => {
  const moment = Date.UTC(2026, 11, 26, 17, 1, 53);
  assert.deepEqual(formatEventTime(moment, { mode: "utc", zero: null }), { time: "17:01:53", date: "26 Dec 2026" });
  assert.deepEqual(formatEventTime(moment, { mode: "mission", zero: moment - 5000 }), { time: "T+00:00:05", date: "" });
  assert.deepEqual([-5, 59_999, 60_000, 47.9 * 3_600_000, 72 * 3_600_000].map(formatAgo), [
    "Just now",
    "Just now",
    "1 min ago",
    "47 h ago",
    "3 days ago",
  ]);
});
