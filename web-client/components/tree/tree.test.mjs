import assert from "node:assert/strict";
import { test } from "node:test";
import { readTreePrefs, withDrop } from "./tree-prefs.ts";
import { ROOT, buildTree, dropPosition, flatten, resolveDrop, rowAfterKey, rowsOf, searchTree, topmost } from "./tree.ts";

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

test("every row knows its place, and how many rows below it are inside it", () => {
  const rows = (isOpen) =>
    rowsOf(tree.roots, isOpen).map((row) => [row.node.id, row.depth, row.position, row.siblingCount, row.hasFolderBeside, row.contentCount]);
  assert.deepEqual(
    rows(() => true),
    [
      ["tanks", 0, 1, 2, true, 4],
      ["lox", 1, 1, 3, true, 0],
      ["ch4", 1, 2, 3, true, 0],
      ["inner", 1, 3, 3, true, 1],
      ["deep", 2, 1, 1, false, 0],
      ["loose", 0, 2, 2, true, 0],
    ],
  );
  assert.deepEqual(
    rows((id) => id !== "inner").map(([id, , , , , contentCount]) => [id, contentCount]),
    [
      ["tanks", 3],
      ["lox", 0],
      ["ch4", 0],
      ["inner", 0],
      ["loose", 0],
    ],
  );
});

test("searching keeps the folders of what matches", () => {
  assert.deepEqual(ids(searchTree(tree.roots, "DEEP")), ["tanks", "inner", "deep"]);
  assert.deepEqual(ids(searchTree(tree.roots, "p_l")), ["tanks", "lox"]);
  assert.deepEqual(ids(searchTree(tree.roots, "/channels/tanks/l", "Channels")), ["tanks", "lox"]);
  assert.deepEqual(ids(searchTree(tree.roots, "nothing")), []);
});

test("folders that only lead to a result are marked, so a bulk action leaves them out", () => {
  const found = flatten(searchTree(tree.roots, "deep"));
  assert.deepEqual(found.map((node) => Boolean(node.isSearchAncestor)), [true, true, false]);
  assert.ok(flatten(searchTree(tree.roots, "tanks")).every((node) => !node.isSearchAncestor));
});

test("a drop reports the new order and which items changed folder", () => {
  assert.deepEqual(drop(["loose"], "lox", "after"), { parentId: "tanks", siblingIds: ["lox", "loose", "ch4", "inner"], movedIds: ["loose"] });
  assert.deepEqual(drop(["ch4"], "lox", "before"), { parentId: "tanks", siblingIds: ["ch4", "lox", "inner"], movedIds: [] });
  assert.deepEqual(drop(["inner", "deep"], ROOT, "inside"), { parentId: ROOT, siblingIds: ["tanks", "loose", "inner"], movedIds: ["inner"] });
});

test("what is inside a chosen folder comes along with it", () => {
  const chosen = (...ids) => topmost(tree, new Set(ids)).map((node) => node.id);
  assert.deepEqual(chosen("loose", "deep", "inner", "lox"), ["lox", "inner", "loose"]);
  assert.deepEqual(chosen("deep", "tanks"), ["tanks"]);
});

test("a folder cannot be dropped into itself, and drops that change nothing are ignored", () => {
  assert.equal(drop(["tanks"], "deep", "after"), null);
  assert.equal(drop(["tanks"], "tanks", "inside"), null);
  assert.equal(drop(["loose"], "tanks", "after"), null);
  assert.equal(drop(["lox"], "unknown", "inside"), null);
});

test("the arrow keys, Home and End move through the visible rows", () => {
  const visible = flatten(tree.roots, (id) => id !== "inner");
  const after = (id, key) => rowAfterKey(visible, id, key)?.id;
  assert.deepEqual([after("lox", "ArrowDown"), after("lox", "ArrowUp"), after("inner", "ArrowDown")], ["ch4", "tanks", "loose"]);
  assert.deepEqual([after("tanks", "ArrowUp"), after("loose", "ArrowDown")], ["tanks", "loose"], "stops at the ends");
  assert.deepEqual([after(undefined, "ArrowDown"), after(undefined, "ArrowUp")], ["tanks", "loose"]);
  assert.deepEqual([after("ch4", "Home"), after("ch4", "End")], ["tanks", "loose"]);
  assert.deepEqual([after("tanks", "ArrowRight"), after("inner", "ArrowRight"), after("lox", "ArrowRight")], ["lox", undefined, undefined]);
  assert.deepEqual([after("ch4", "ArrowLeft"), after("tanks", "ArrowLeft")], ["tanks", undefined]);
  assert.equal(rowAfterKey([], undefined, "ArrowDown"), undefined);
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
  assert.deepEqual(readTreePrefs("broken"), readTreePrefs(undefined));
  assert.deepEqual(readTreePrefs({ collapsed: ["a", 1], order: { a: ["b", null] } }), {
    collapsed: ["a"],
    order: { a: ["b"] },
  });
  const prefs = readTreePrefs({ order: { gone: ["lox"], tanks: ["lox", "gone"] } });
  assert.deepEqual(withDrop(prefs, tree, drop(["loose"], "tanks", "before")).order, { tanks: ["lox"], [ROOT]: ["loose", "tanks"] });
});
