import assert from "node:assert/strict";
import test from "node:test";
import {
  EMPTY_TREE_PREFS,
  ROOT_ID,
  ancestorsOf,
  applyTreePrefs,
  buildTreeFromFlat,
  computeDropPosition,
  expandCollapsed,
  filterFolderTree,
  filterTree,
  formatTreeEntries,
  getVisibleIds,
  hasFolder,
  indexTree,
  normalizeTreePrefs,
  planArchiveNodes,
  pruneFolder,
  resolveDraggedIds,
  resolveDrop,
  resolveSelectionTargets,
  sameDropTarget,
  selectTreeRange,
  stepVisibleId,
  toFolderTree,
  toggleCollapsed,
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
  assert.equal(hasFolder(pruneFolder(folderRoot, "g1"), "g1"), false);
  assert.equal(filterFolderTree(folderRoot, "ops")?.children.length, 1);
  assert.equal(filterFolderTree(folderRoot, "work")?.children.length, 0);
  assert.equal(filterFolderTree(folderRoot, "missing"), null);
});

test("indexTree, ancestorsOf, and getVisibleIds reflect open folders", () => {
  const tree = sampleTree();
  const idx = indexTree(tree);

  assert.deepEqual(
    ancestorsOf(idx, "a").map((g) => g.id),
    ["g1"],
  );
  assert.deepEqual(getVisibleIds(tree, new Set(["g1"])), ["g1", "a", "b", "g2", "d"]);
  assert.deepEqual(getVisibleIds(tree, (id) => id === "g1"), ["g1", "a", "b", "g2", "d"]);
});

test("filterTree matches leaves with ancestors, full groups, keys, and paths", () => {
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

  const keyedTree = [
    {
      id: "g1",
      name: "Test",
      children: [{ id: "k1", name: "IMU Sensor", key: "test_imu_a" }],
    },
  ];
  assert.equal(filterTree(keyedTree, "imu_a", "Channels").length, 1);
  assert.equal(filterTree(keyedTree, "Channels/Test/imu", "Channels").length, 1);
  assert.equal(filterTree(keyedTree, "c", "Channels").length, 0);
});

test("applyTreePrefs applies sibling ordering and safely breaks cycles on local overrides", () => {
  const base = sampleTree();
  const cyclic = normalizeTreePrefs({
    collapsed: ["g1"],
    parents: { g1: "g2", g2: "g1", ghost: "g1" },
    order: { [ROOT_ID]: ["d"] },
  });

  const laidOut = applyTreePrefs(base, cyclic, true);
  assert.equal(indexTree(laidOut).nodes.size, 6);
  assert.equal(laidOut[0].id, "d");

  const orderOnly = applyTreePrefs(base, { collapsed: [], order: { [ROOT_ID]: ["d", "g2"] } });
  assert.deepEqual(
    orderOnly.map((n) => n.id),
    ["d", "g2", "g1"],
  );
});

test("resolveDrop rejects self, descendant, and no-op drops", () => {
  const idx = indexTree(sampleTree());

  assert.equal(
    resolveDrop(idx, EMPTY_TREE_PREFS, ["g1"], { kind: "node", id: "g1", position: "inside" }),
    null,
  );
  assert.equal(
    resolveDrop(idx, EMPTY_TREE_PREFS, ["g1"], { kind: "node", id: "a", position: "before" }),
    null,
  );
  assert.equal(
    resolveDrop(idx, EMPTY_TREE_PREFS, ["a"], { kind: "node", id: "b", position: "before" }),
    null,
  );
  assert.equal(resolveDrop(idx, EMPTY_TREE_PREFS, ["d"], { kind: "root" }), null);

  const valid = resolveDrop(idx, EMPTY_TREE_PREFS, ["b"], {
    kind: "node",
    id: "a",
    position: "before",
  });
  assert.ok(valid);
  assert.deepEqual(valid.reparentedIds, []);
  assert.deepEqual(valid.nextOrder.g1, ["b", "a"]);
});

test("resolveDrop computes reparented IDs, drops redundant descendants, and prunes stale keys", () => {
  const base = sampleTree();
  const baseIdx = indexTree(base);

  const stalePrefs = {
    collapsed: [],
    parents: { deletedNode: "g1" },
    order: { deletedGroup: ["deletedNode"], g2: ["c", "deletedNode"] },
  };

  const dropToRoot = resolveDrop(baseIdx, stalePrefs, ["c"], { kind: "root" }, {
    baseIndex: baseIdx,
    localReparent: true,
  });
  assert.ok(dropToRoot);
  assert.deepEqual(dropToRoot.reparentedIds, ["c"]);
  assert.equal(dropToRoot.nextParents?.c, ROOT_ID);
  assert.equal("deletedNode" in (dropToRoot.nextParents ?? {}), false);
  assert.equal("deletedGroup" in dropToRoot.nextOrder, false);
  assert.equal("g2" in dropToRoot.nextOrder, false);

  const nextPrefs = {
    collapsed: [],
    order: dropToRoot.nextOrder,
    parents: dropToRoot.nextParents,
  };
  const after = applyTreePrefs(base, nextPrefs, true);
  assert.deepEqual(
    after.map((n) => n.id),
    ["g1", "g2", "d", "c"],
  );

  const afterIdx = indexTree(after);
  const movedGroup = resolveDrop(
    afterIdx,
    nextPrefs,
    ["g1", "a"],
    { kind: "node", id: "g2", position: "inside" },
    { baseIndex: baseIdx, localReparent: true },
  );
  assert.ok(movedGroup);
  assert.deepEqual(movedGroup.movingIds, ["g1"]);
  assert.equal(movedGroup.nextParents?.g1, "g2");
  assert.equal("a" in (movedGroup.nextParents ?? {}), false);
  assert.deepEqual(movedGroup.nextOrder.g2, ["g1"]);
});

test("normalizeTreePrefs, collapse helpers, selection helpers, formatting, and DnD helpers", () => {
  assert.deepEqual(normalizeTreePrefs(null), EMPTY_TREE_PREFS);
  assert.deepEqual(normalizeTreePrefs([]), EMPTY_TREE_PREFS);
  assert.deepEqual(
    normalizeTreePrefs({
      collapsed: ["g1", 42, "g1"],
      parents: { a: 123, b: "g1" },
      order: { g1: ["a", 42] },
    }),
    { collapsed: ["g1"], parents: { b: "g1" }, order: { g1: ["a"] } },
  );

  const toggled = toggleCollapsed(EMPTY_TREE_PREFS, "g1");
  assert.deepEqual(toggled.collapsed, ["g1"]);
  assert.deepEqual(expandCollapsed(toggled, "g1").collapsed, []);
  assert.equal(expandCollapsed(EMPTY_TREE_PREFS, "g1"), EMPTY_TREE_PREFS);

  const tree = sampleTree();
  const idx = indexTree(tree);
  const visible = ["g1", "a", "b", "g2", "c", "d"];

  assert.deepEqual([...selectTreeRange(visible, "a", "g2", new Set(), false).selected], ["a", "b", "g2"]);
  assert.deepEqual([...selectTreeRange(visible, "a", "b", new Set(["d"]), true).selected], ["d", "a", "b"]);
  assert.equal(stepVisibleId(visible, "a", 1), "b");
  assert.equal(stepVisibleId(visible, undefined, -1), "d");

  const targets = resolveSelectionTargets(idx, visible, new Set(["a", "c"]));
  assert.equal(formatTreeEntries(targets, "name", "Workspaces"), "LOX Tank\nBus A");
  assert.equal(
    formatTreeEntries(targets, "path", "Workspaces"),
    "/Workspaces/Propulsion/LOX Tank\n/Workspaces/Power/Bus A",
  );
  assert.equal(formatTreeEntries(targets, "id", "Workspaces"), "a\nc");

  assert.equal(computeDropPosition(tree[0], true, 0.9), "inside");
  assert.equal(computeDropPosition(tree[0], false, 0.9), "after");
  assert.equal(computeDropPosition(tree[2], false, 0.2), "before");
  assert.equal(sameDropTarget({ kind: "root" }, { kind: "root" }), true);
  assert.equal(sameDropTarget({ kind: "node", id: "a", position: "before" }, { kind: "node", id: "a", position: "after" }), false);
  assert.deepEqual(resolveDraggedIds(idx, "b", new Set(["b", "a"])), ["a", "b"]);
  assert.deepEqual(resolveDraggedIds(idx, "d", new Set(["a"])), ["d"]);
});

test("planArchiveNodes handles recursive archiving and non-recursive promotion", () => {
  const rows = [
    { id: "r", parent_id: null, name: "Workspaces", type: "ROOT" },
    { id: "a", parent_id: "r", name: "Folder A", type: "GROUP" },
    { id: "b", parent_id: "a", name: "Leaf B", type: "SCHEMATIC" },
    { id: "c", parent_id: "a", name: "Folder C", type: "GROUP" },
    { id: "d", parent_id: "c", name: "Leaf D", type: "GRID" },
  ];

  assert.deepEqual(planArchiveNodes(rows, ["a"], false), {
    reparent: [
      { id: "b", parent_id: "r" },
      { id: "c", parent_id: "r" },
    ],
    archive: ["a"],
  });

  assert.deepEqual(planArchiveNodes(rows, ["c"], false), {
    reparent: [{ id: "d", parent_id: "a" }],
    archive: ["c"],
  });

  const rec = planArchiveNodes(rows, ["a"], true);
  assert.deepEqual(rec.reparent, []);
  assert.equal(rec.archive[0], "d");
  assert.equal(rec.archive.at(-1), "a");
  assert.deepEqual(new Set(rec.archive), new Set(["a", "b", "c", "d"]));

  assert.deepEqual(planArchiveNodes(rows, ["a", "c"], false), {
    reparent: [
      { id: "b", parent_id: "r" },
      { id: "d", parent_id: "r" },
    ],
    archive: ["c", "a"],
  });

  assert.deepEqual(planArchiveNodes(rows, ["r"], true), { reparent: [], archive: [] });
});
