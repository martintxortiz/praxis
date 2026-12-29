import assert from "node:assert/strict";
import { test } from "node:test";
import { describe, describeUsed, planDelete, planRestore, readArchive, withContents } from "./archive.ts";

const raw = (id, parent_id, tree, type, more = {}) => ({
  ...{ id, parent_id, tree, type, name: id, folders: [], key: null, archived: false, updated_at: "2026-12-28T10:00:00Z", used_by: null },
  ...more,
});
const NODES = readArchive([
  raw("pumps", "rack", "Channels", "GROUP", { archived: true, folders: ["rack"] }),
  raw("inner", "pumps", "Channels", "GROUP"),
  raw("p_a", "inner", "Channels", "DATA", { key: "p_a", archived: true }),
  raw("p_b", "inner", "Channels", "DATA", { key: "p_b", used_by: "Pump A" }),
  raw("p_c", "pumps", "Channels", "COMMAND", { key: "p_c" }),
  raw("fill", "root", "Workspaces", "SCHEMATIC", { archived: true }),
]);
const idsOf = (nodes) => nodes.map(({ id }) => id);

test("the archive is only accepted when all of it is valid", () => {
  assert.equal(NODES.length, 6);
  assert.deepEqual([NODES[3].usedBy, NODES[3].key, NODES[0].key, NODES[0].isArchived], ["Pump A", "p_b", "", true]);
  for (const invalid of [{ tree: "Runs" }, { type: "DATA" }, { parent_id: null }, { folders: [1] }, { updated_at: 5 }]) {
    assert.equal(readArchive([raw("x", "root", "Workspaces", "GRID", invalid)]), null, JSON.stringify(invalid));
  }
  assert.equal(readArchive({ detail: "error" }), null);
});

test("choosing a folder or a whole tree includes what is inside", () => {
  assert.deepEqual(idsOf(withContents(NODES, ["inner"])), ["inner", "p_a", "p_b"]);
  assert.deepEqual(idsOf(withContents(NODES, ["Workspaces", "p_c"])), ["p_c", "fill"]);
  assert.equal(describe(withContents(NODES, ["pumps", "fill"])), "2 folders, 3 channels and 1 workspace");
});

test("restoring a folder also restores what was archived inside it", () => {
  assert.deepEqual(planRestore(NODES, ["pumps"]), [
    { id: "pumps", archived: false },
    { id: "p_a", archived: false },
  ]);
});

test("restoring from a folder that stays archived moves the item out of it", () => {
  assert.deepEqual(planRestore(NODES, ["p_a", "p_c"]), [
    { id: "p_a", archived: false, parent_id: "rack" },
    { id: "p_c", archived: false, parent_id: "rack" },
  ]);
  assert.deepEqual(planRestore(NODES, ["inner"]), [
    { id: "inner", archived: false, parent_id: "rack" },
    { id: "p_a", archived: false },
  ]);
});

test("what a connected device uses is not deleted, and neither are its folders", () => {
  const { deleted, used } = planDelete(NODES, ["Channels", "Workspaces"]);
  assert.deepEqual([idsOf(deleted), idsOf(used)], [["p_a", "p_c", "fill"], ["p_b"]]);
  assert.deepEqual(idsOf(planDelete(NODES, ["p_b"]).deleted), []);
});

test("the user reads why something stays", () => {
  const [pump] = readArchive([raw("Pump A", "root", "Devices", "DEVICE", { used_by: "Pump A" })]);
  const [valve] = readArchive([raw("valve_p", "root", "Channels", "DATA", { used_by: "Valve rack" })]);
  assert.equal(describeUsed([pump]), "Pump A will stay, because it is connected.");
  assert.equal(describeUsed([valve]), "valve_p will stay, because Valve rack still uses it.");
  assert.equal(describeUsed([valve, valve]), "2 channels will stay, because Valve rack still uses them.");
  assert.equal(describeUsed([pump, valve]), "1 device and 1 channel will stay, because connected devices still use them.");
});

test("archived folders with circular parents do not overflow the stack", () => {
  const cyclic = readArchive([
    raw("a", "b", "Channels", "GROUP", { archived: true }),
    raw("b", "a", "Channels", "GROUP", { archived: true }),
  ]);
  assert.deepEqual(idsOf(withContents(cyclic, ["a"])), ["a", "b"]);
  assert.equal(planRestore(cyclic, ["a"]).length, 2);
});
