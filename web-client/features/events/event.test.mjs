import assert from "node:assert/strict";
import { test } from "node:test";
import { countActive, formatDuration, formatEventTime, inOrder, readEvents, systemsOf } from "./event.ts";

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

test("times are in UTC, and durations stay short", () => {
  assert.equal(formatEventTime(Date.UTC(2026, 11, 26, 17, 1, 53)), "12-26 17:01:53");
  assert.deepEqual([1234, 59_990, 185 * 60_000].map(formatDuration), ["1.2 s", "1 min", "3 h 5 min"]);
});
