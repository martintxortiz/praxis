import assert from "node:assert/strict";
import { test } from "node:test";
import { readTreePrefs, withDrop } from "./tree-prefs.ts";
import { ROOT, buildTree, dropPosition, flatten, resolveDrop, searchTree } from "./tree.ts";

const item = (id, parentId = ROOT, isGroup = false, key = "") => ({ id, parentId, name: id, key, isGroup });
const ITEMS = [
  item("tanks", ROOT, true),
  item("lox", "tanks", false, "p_lox"),
  item("ch4", "tanks"),
  item("inner", "tanks", true),
  item("deep", "inner"),
  item("loose"),
];
const tree = buildTree(ITEMS);
const ids = (nodes) => flatten(nodes).map((node) => node.id);
const drop = (dragged, id, position) => resolveDrop(tree, new Set(dragged), { id, position });

test("items are listed under their folders, in the saved order first", () => {
  assert.deepEqual(ids(tree.roots), ["tanks", "lox", "ch4", "inner", "deep", "loose"]);
  assert.deepEqual(ids(buildTree(ITEMS, { [ROOT]: ["loose"], tanks: ["inner", "gone", "ch4"] }).roots), [
    "loose",
    "tanks",
    "inner",
    "deep",
    "ch4",
    "lox",
  ]);
  assert.deepEqual(
    flatten(tree.roots, (id) => id !== "tanks").map((node) => node.id),
    ["tanks", "loose"],
  );
});

test("searching keeps the folders of what matches", () => {
  assert.deepEqual(ids(searchTree(tree.roots, "DEEP")), ["tanks", "inner", "deep"]);
  assert.deepEqual(ids(searchTree(tree.roots, "p_l")), ["tanks", "lox"]);
  assert.deepEqual(ids(searchTree(tree.roots, "/channels/tanks/l", "Channels")), ["tanks", "lox"]);
  assert.deepEqual(ids(searchTree(tree.roots, "nothing")), []);
});

test("a drop reports the new order and which items changed folder", () => {
  assert.deepEqual(drop(["loose"], "lox", "after"), { parentId: "tanks", siblingIds: ["lox", "loose", "ch4", "inner"], movedIds: ["loose"] });
  assert.deepEqual(drop(["ch4"], "lox", "before"), { parentId: "tanks", siblingIds: ["ch4", "lox", "inner"], movedIds: [] });
  assert.deepEqual(drop(["inner", "deep"], ROOT, "inside"), { parentId: ROOT, siblingIds: ["tanks", "loose", "inner"], movedIds: ["inner"] });
});

test("a folder cannot be dropped into itself, and drops that change nothing are ignored", () => {
  assert.equal(drop(["tanks"], "deep", "after"), null);
  assert.equal(drop(["tanks"], "tanks", "inside"), null);
  assert.equal(drop(["loose"], "tanks", "after"), null);
  assert.equal(drop(["lox"], "unknown", "inside"), null);
});

test("the pointer position on a row decides where a drop goes", () => {
  const [folder] = tree.roots;
  assert.deepEqual(
    [0.1, 0.5, 0.9].map((ratio) => dropPosition(folder, false, ratio)),
    ["before", "inside", "after"],
  );
  assert.equal(dropPosition(folder, true, 0.9), "inside");
  assert.deepEqual(
    [0.4, 0.6].map((ratio) => dropPosition(tree.byId.get("lox"), false, ratio)),
    ["before", "after"],
  );
});

test("unreadable preferences are ignored, and deleted items are forgotten", () => {
  assert.deepEqual(readTreePrefs("{broken"), readTreePrefs(undefined));
  assert.deepEqual(readTreePrefs('{"collapsed":["a",1],"order":{"a":["b",null]},"parents":{"c":2}}'), {
    collapsed: ["a"],
    order: { a: ["b"] },
    parents: {},
  });
  const prefs = readTreePrefs('{"order":{"gone":["lox"],"tanks":["lox","gone"]}}');
  assert.deepEqual(withDrop(prefs, tree, drop(["loose"], "tanks", "before")).order, { tanks: ["lox"], [ROOT]: ["loose", "tanks"] });
});
