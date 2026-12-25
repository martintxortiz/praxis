import assert from "node:assert/strict";
import { test } from "node:test";
import { channelKey, hasUnit, isChannelKey, planArchive, readNodes, toChannelKey } from "./node.ts";

const raw = (id, parentId, type, content = {}) => ({ id, parent_id: parentId, type, name: id, content });
const NODES = readNodes(
  [raw("root", null, "ROOT"), raw("a", "root", "GROUP"), raw("b", "a", "GROUP"), raw("c", "b", "DATA", { key: "p_c", unit: "bar" }), raw("d", "a", "COMMAND")],
  "Channels",
);

test("nodes from the API are only accepted when all of them are valid", () => {
  assert.equal(NODES.length, 5);
  assert.deepEqual(NODES.map(channelKey), ["root", "a", "b", "p_c", "d"]);
  assert.deepEqual(NODES.map((node) => node.unit), ["", "", "", "bar", ""]);
  assert.equal(readNodes([raw("x", null, "SCHEMATIC")], "Channels"), null);
  assert.equal(readNodes([raw("x", null, "DATA"), raw("x", null, "DATA")], "Channels"), null);
  assert.equal(readNodes([raw("x", 4, "DATA")], "Channels"), null);
  assert.equal(readNodes({ detail: "error" }, "Channels"), null);
});

test("channel keys only have letters, numbers and underscores", () => {
  assert.equal(toChannelKey("LOX tank-pressure (1)"), "LOX_tankpressure_1");
  assert.ok(isChannelKey("p_1"));
  for (const invalid of ["", "a b", "a/b", 4]) assert.ok(!isChannelKey(invalid));
});

test("only channels that are measured have a unit", () => {
  assert.deepEqual(["DATA", "VIRTUAL", "COMMAND", "GROUP", "SCHEMATIC"].filter(hasUnit), ["DATA", "VIRTUAL"]);
});

test("archiving a folder with its contents starts at the bottom", () => {
  assert.deepEqual(planArchive(NODES, ["a", "root"], true), { moves: [], archivedIds: ["c", "b", "d", "a"] });
});

test("archiving only a folder moves its contents to the closest folder that stays", () => {
  assert.deepEqual(planArchive(NODES, ["a", "b"], false), {
    moves: [
      { id: "c", parentId: "root" },
      { id: "d", parentId: "root" },
    ],
    archivedIds: ["b", "a"],
  });
});

test("folders that are inside each other do not hang archiving", () => {
  const loop = readNodes([raw("a", "b", "GROUP"), raw("b", "a", "GROUP"), raw("c", null, "DATA")], "Channels");
  assert.deepEqual(planArchive(loop, ["c"], true).archivedIds, ["c"]);
});
