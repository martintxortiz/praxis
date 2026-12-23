import assert from "node:assert/strict";
import test from "node:test";
import {
  EMPTY_TREE_LAYOUT,
  ROOT_ID,
  ancestorsOf,
  applyTreeLayout,
  buildTreeFromFlat,
  canDropNodes,
  filterTree,
  findTreeItem,
  getVisibleIds,
  hasFolder,
  indexTree,
  moveTreeNodes,
  normalizeTreeLayout,
  toFolderTree,
} from "./tree.ts";

const sampleTree = () => [
  {
    id: "g1",
    name: "Propulsion",
    children: [
      { id: "a", name: "LOX Tank" },
      { id: "b", name: "CH4 Tank" },
    ],
  },
  {
    id: "g2",
    name: "Power",
    children: [{ id: "c", name: "Bus A" }],
  },
  { id: "d", name: "Overview" },
];

test("buildTreeFromFlat preserves sibling order and builds folders", () => {
  const { rootId, rootLabel, tree } = buildTreeFromFlat(
    [
      { id: "r", parent_id: null, name: "Workspaces", type: "ROOT" },
      { id: "g1", parent_id: "r", name: "Ops", type: "GROUP" },
      { id: "n1", parent_id: "g1", name: "Main", type: "GRID" },
      { id: "n2", parent_id: "r", name: "Summary", type: "TABLE" },
    ],
    () => undefined,
  );

  assert.equal(rootId, "r");
  assert.equal(rootLabel, "Workspaces");
  assert.equal(tree.length, 2);
  assert.equal(tree[0].id, "g1");
  assert.equal(tree[0].children[0].id, "n1");
  assert.equal(tree[1].id, "n2");

  const folderRoot = { id: rootId, name: rootLabel, children: toFolderTree(tree) };
  assert.equal(hasFolder(folderRoot, "g1"), true);
  assert.equal(hasFolder(folderRoot, "n1"), false);
});

test("indexTree, ancestorsOf, and getVisibleIds reflect open folders", () => {
  const tree = sampleTree();
  const idx = indexTree(tree);

  assert.deepEqual(
    ancestorsOf(idx, "a").map((g) => g.id),
    ["g1"],
  );
  assert.deepEqual(getVisibleIds(tree, new Set(["g1"])), [
    "g1",
    "a",
    "b",
    "g2",
    "d",
  ]);
});

test("filterTree matches leaves with ancestors and full matching groups", () => {
  const tree = sampleTree();

  const leafMatch = filterTree(tree, "  bus ");
  assert.equal(leafMatch.length, 1);
  assert.equal(leafMatch[0].id, "g2");
  assert.deepEqual(
    leafMatch[0].children.map((c) => c.id),
    ["c"],
  );

  const groupMatch = filterTree(tree, "PROPULSION");
  assert.equal(groupMatch.length, 1);
  assert.deepEqual(
    groupMatch[0].children.map((c) => c.id),
    ["a", "b"],
  );

  assert.deepEqual(filterTree(tree, "missing"), []);
});

test("applyTreeLayout breaks cycles and appends newly added server nodes", () => {
  const base = sampleTree();
  const cyclic = normalizeTreeLayout({
    parents: { g1: "g2", g2: "g1", ghost: "g1" },
    order: { [ROOT_ID]: ["d"] },
  });

  const laidOut = applyTreeLayout(base, cyclic);
  const idx = indexTree(laidOut);
  assert.equal(idx.nodes.size, 6);
  // "d" comes first per order override; remaining root items append in base order.
  assert.equal(laidOut[0].id, "d");
});

test("canDropNodes rejects self, descendant, and no-op drops", () => {
  const tree = sampleTree();
  const idx = indexTree(tree);

  // Cannot drop folder onto itself or inside its own child.
  assert.equal(
    canDropNodes(idx, ["g1"], { kind: "node", id: "g1", position: "inside" }),
    false,
  );
  assert.equal(
    canDropNodes(idx, ["g1"], { kind: "node", id: "a", position: "before" }),
    false,
  );

  // No-op: dropping "a" before its own next sibling "b" changes nothing.
  assert.equal(
    canDropNodes(idx, ["a"], { kind: "node", id: "b", position: "before" }),
    false,
  );
  // No-op: dropping last root item "d" onto root changes nothing.
  assert.equal(canDropNodes(idx, ["d"], { kind: "root" }), false);
  // Valid: dropping "b" before "a" reorders siblings.
  assert.equal(
    canDropNodes(idx, ["b"], { kind: "node", id: "a", position: "before" }),
    true,
  );
});

test("moveTreeNodes moves nodes, drops redundant descendants, and prunes dead entries", () => {
  const base = sampleTree();
  const baseIdx = indexTree(base);

  const staleLayout = {
    parents: { deletedNode: "g1" },
    order: { deletedGroup: ["deletedNode"], g2: ["c", "deletedNode"] },
  };

  // Dragging c out of g2 into root leaves g2 empty and prunes stale keys.
  const next = moveTreeNodes(baseIdx, baseIdx, staleLayout, ["c"], {
    kind: "root",
  });
  assert.ok(next);
  assert.equal(next.parents.c, ROOT_ID);
  assert.equal("deletedNode" in next.parents, false);
  assert.equal("deletedGroup" in next.order, false);
  assert.equal("g2" in next.order, false);

  const after = applyTreeLayout(base, next, baseIdx);
  assert.deepEqual(
    after.map((n) => n.id),
    ["g1", "g2", "d", "c"],
  );

  // Dragging both g1 and its child "a" moves only g1 (keeping "a" inside g1).
  const afterIdx = indexTree(after);
  const movedGroup = moveTreeNodes(
    baseIdx,
    afterIdx,
    next,
    ["g1", "a"],
    { kind: "node", id: "g2", position: "inside" },
  );
  assert.ok(movedGroup);
  assert.equal(movedGroup.parents.g1, "g2");
  assert.equal("a" in movedGroup.parents, false);
  assert.deepEqual(movedGroup.order.g2, ["g1"]);
});

test("normalizeTreeLayout ignores malformed values", () => {
  assert.deepEqual(normalizeTreeLayout(null), EMPTY_TREE_LAYOUT);
  assert.deepEqual(normalizeTreeLayout([]), EMPTY_TREE_LAYOUT);
  assert.deepEqual(
    normalizeTreeLayout({ parents: { a: 123, b: "g1" }, order: { g1: ["a", 42] } }),
    { parents: { b: "g1" }, order: { g1: ["a"] } },
  );
});

test("findTreeItem finds nested leaves and ignores groups", () => {
  const tree = sampleTree();
  assert.equal(findTreeItem(tree, "b")?.name, "CH4 Tank");
  assert.equal(findTreeItem(tree, "d")?.name, "Overview");
  assert.equal(findTreeItem(tree, "g1"), null);
  assert.equal(findTreeItem(tree, "missing"), null);
});
