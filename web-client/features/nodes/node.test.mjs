import assert from "node:assert/strict";
import { test } from "node:test";
import { canSend, channelKey, hasUnit, isChannelKey, isSwitch, planArchive, readNodes, readbackKey, toChannelKey, unitsByKey } from "./node.ts";

const raw = (id, parentId, type, content = {}) => ({ id, parent_id: parentId, type, name: id, content });
const NODES = readNodes(
  [
    raw("root", null, "ROOT"),
    raw("a", "root", "GROUP"),
    raw("b", "a", "GROUP"),
    raw("c", "b", "DATA", { key: "p_c", unit: "bar" }),
    raw("d", "a", "COMMAND"),
  ],
  "Channels",
);

test("nodes from the API are only accepted when all of them are valid", () => {
  assert.equal(NODES.length, 5);
  assert.deepEqual(NODES.map(channelKey), ["root", "a", "b", "p_c", "d"]);
  assert.deepEqual(
    NODES.map((node) => node.unit),
    ["", "", "", "bar", ""],
  );
  assert.equal(readNodes([raw("x", null, "SCHEMATIC")], "Channels"), null);
  assert.equal(readNodes([raw("x", null, "DATA"), raw("x", null, "DATA")], "Channels"), null);
  assert.equal(readNodes([raw("x", 4, "DATA")], "Channels"), null);
  assert.equal(readNodes({ detail: "error" }, "Channels"), null);
});

test("devices are read with the ID that they connect with", () => {
  const [device] = readNodes([raw("a", null, "DEVICE", { key: "2945858385" })], "Devices");
  assert.deepEqual([device.key, device.dataType, canSend(device)], ["2945858385", null, false]);
  assert.equal(readNodes([raw("a", null, "DEVICE")], "Channels"), null);
});

test("channel keys only have letters, numbers and underscores", () => {
  assert.equal(toChannelKey("LOX tank-pressure (1)"), "LOX_tankpressure_1");
  assert.ok(isChannelKey("p_1"));
  for (const invalid of ["", "a b", "a/b", 4]) assert.ok(!isChannelKey(invalid));
});

test("only channels that measure numbers have a unit", () => {
  assert.deepEqual(
    ["DATA", "VIRTUAL", "COMMAND", "GROUP", "SCHEMATIC"].filter((type) => hasUnit(type, "float")),
    ["DATA", "VIRTUAL"],
  );
  assert.deepEqual(
    ["float", "int", "bool", "str"].filter((dataType) => hasUnit("DATA", dataType)),
    ["float", "int"],
  );
});

test("commands with a type can be sent, also before a device has them, next to the channel that measures them", () => {
  const nodes = readNodes(
    [
      raw("a", null, "COMMAND", { key: "lamp_on_cmd", type: "bool", devices: ["1000000001"], priority: "critical" }),
      raw("b", null, "DATA", { key: "lamp_on_state", type: "bool" }),
      raw("c", null, "COMMAND", { key: "speed_cmd", type: "float" }),
      raw("d", null, "COMMAND", { key: "by_hand_cmd", type: "bool" }),
    ],
    "Channels",
  );
  assert.deepEqual(nodes.filter(canSend).map(channelKey), ["lamp_on_cmd", "speed_cmd", "by_hand_cmd"]);
  assert.deepEqual(nodes.filter(isSwitch).map(channelKey), ["lamp_on_cmd", "by_hand_cmd"]);
  assert.deepEqual(
    nodes.map((node) => node.deviceIds),
    [["1000000001"], [], [], []],
  );
  assert.deepEqual(
    nodes.map((node) => node.priority),
    ["critical", "normal", "normal", "normal"],
  );
  assert.deepEqual(
    nodes.map((node) => node.dataType),
    ["bool", "bool", "float", "bool"],
  );
  assert.deepEqual(
    NODES.map((node) => node.dataType),
    [null, null, null, null, null],
  );
  assert.deepEqual(
    nodes.map((node) => readbackKey(nodes, node)),
    ["lamp_on_state", undefined, undefined, undefined],
  );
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

test("a key that two channels give different units has no unit, and each channel keeps its own", () => {
  const channels = readNodes(
    [raw("a", null, "DATA", { key: "temp", unit: "C" }), raw("b", null, "DATA", { key: "temp", unit: "F" }), raw("c", null, "DATA", { key: "p", unit: "bar" })],
    "Channels",
  );
  assert.deepEqual([...unitsByKey(channels)], [["temp", ""], ["p", "bar"]]);
  assert.deepEqual(channels.map((channel) => channel.unit), ["C", "F", "bar"]);
});
