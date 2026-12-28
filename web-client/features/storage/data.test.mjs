import assert from "node:assert/strict";
import { test } from "node:test";
import { describe, OTHER_COLOR, readStoredData, segmentsOf, withColors } from "./data.ts";

const raw = (device, bytes, more = {}) => ({
  ...{ device, name: `Device ${device}`, is_connected: false, is_deleting: false, bytes, samples: 1204, events: 1, commands: 0 },
  ...{ start: "2026-12-03T00:00:00Z", end: "2026-12-29T00:00:00Z", ...more },
});
const read = (...sources) => readStoredData({ sources, is_busy: false }).sources;

test("sizes from the API are only accepted when all of them are valid", () => {
  const [source] = read(raw("1", 5));
  assert.deepEqual(source.days, ["3 Dec 2026", "28 Dec 2026"]);
  assert.deepEqual(readStoredData({ sources: null, is_busy: true }), { sources: null, isBusy: true });
  assert.equal(read(raw("1", 5, { start: null, end: null }))[0].days, null);
  for (const invalid of [{ bytes: "5" }, { device: 1 }, { samples: null }]) {
    assert.equal(readStoredData({ sources: [raw("1", 5, invalid)], is_busy: false }), null);
  }
  for (const invalid of [null, [], { sources: [] }, { sources: "", is_busy: true }]) assert.equal(readStoredData(invalid), null);
});

test("the dialog names what is lost, and leaves out what there is none of", () => {
  assert.equal(describe(read(raw("1", 5), raw("2", 5))), "2,408 samples and 2 events");
  assert.equal(describe(read(raw("1", 5, { events: 2, commands: 1 }))), "1,204 samples, 2 events and 1 command");
});

test("a source keeps its color, and those after the eighth share one part of the bar", () => {
  const many = read(...Array.from({ length: 10 }, (_, index) => raw(`${index}`, 100 - index * 10)));
  const colors = withColors(new Map(), many);
  const segments = segmentsOf(many, colors);
  assert.deepEqual([colors.size, new Set(colors.values()).size, segments.length], [8, 8, 9]);
  assert.deepEqual([segments[8].color, segments[8].bytes, segments[8].label], [OTHER_COLOR, 30, "2 more: 30 B (5%)"]);
  const later = withColors(colors, many.slice(1).reverse());
  assert.deepEqual([...later], [...colors]);
  assert.equal(segmentsOf(read(raw("0", 0)), colors).length, 0);
});
