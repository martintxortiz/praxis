import assert from "node:assert/strict";
import { test } from "node:test";
import { endPoint } from "../model/ports.ts";
import { saveDocument } from "../model/document.ts";
import { encodeBlueprint } from "./blueprint.ts";
import { SchematicEditor } from "./editor.ts";
import { createHistory, record } from "./history.ts";
import { Saver } from "./saver.ts";

const box = (id, x, y) => ({ kind: "asset", asset: "box", id, x, y, width: 100, height: 60 });
const at = (widgetId, side) => ({ widgetId, side });
const tap = (connectionId, t) => ({ kind: "tap", connectionId, t });
const CONTENT = {
  components: [box("a", 0, 0), box("b", 400, 0), box("c", 200, 300)],
  connections: [
    { id: "main", from: at("a", "right"), to: at("b", "left") },
    { id: "branch", from: tap("main", 0.5), to: at("c", "top") },
  ],
};
let toasts = [];
const takeToasts = () => toasts.splice(0).map((toast) => toast.text);
const open = (content = CONTENT, save = async () => ({ ok: true, value: "2" })) =>
  new SchematicEditor({ content, updatedAt: "1" }, save, (toast) => toasts.push(toast));
const idsIn = (editor) => [...editor.getState().document.widgets, ...editor.getState().document.connections].map((item) => item.id);
const select = (editor, ...ids) => editor.select(new Set(ids));
const pause = () => new Promise((resolve) => setTimeout(resolve, 5));

test("undo and redo step through edits, and quick repeats of one edit are a single step", () => {
  const editor = open();
  select(editor, "a");
  editor.edit({ label: "T" });
  editor.edit({ label: "Ta" });
  editor.nudge({ x: 1, y: 0 });
  editor.undo();
  assert.deepEqual([editor.selectedWidgets[0].x, editor.selectedWidgets[0].label], [0, "Ta"]);
  editor.undo();
  assert.equal(editor.selectedWidgets[0].label, "");
  assert.ok(!editor.canUndo);
  editor.redo();
  editor.redo();
  assert.equal(editor.selectedWidgets[0].x, 1);
});

test("a slow drag is one step, the next drag is another, and a drag back to the start is none", () => {
  const isSame = (a, b) => a.x === b.x;
  const drag = (history, interaction, ...changes) =>
    changes.reduce((next, [x, time]) => record(next, { x }, { group: "x", interaction, time, isSame }), history);
  const first = drag(createHistory({ x: 0 }), 1, [1, 0], [2, 5000]);
  assert.deepEqual(first.past, [{ x: 0 }]);
  assert.deepEqual(drag(first, 2, [3, 5010]).past, [{ x: 0 }, { x: 2 }]);
  const back = drag(first, 2, [3, 5010], [2, 5020]);
  assert.deepEqual([back.past, back.present], [[{ x: 0 }], { x: 2 }]);
  assert.deepEqual(drag(back, 2, [4, 5030]).past, [{ x: 0 }, { x: 2 }]);
});

test("widgets are placed along one axis, each at its own position, and stay within the limits", () => {
  const editor = open();
  select(editor, "a", "b");
  editor.place(
    "x",
    new Map([
      ["a", 10],
      ["b", 1e9],
    ]),
  );
  assert.deepEqual(
    editor.selectedWidgets.map(({ x, y }) => [x, y]),
    [
      [10, 0],
      [1e7, 0],
    ],
  );
  editor.undo();
  assert.deepEqual(
    editor.selectedWidgets.map(({ x }) => x),
    [0, 400],
  );
  assert.ok(!editor.canUndo);
});

test("junctions stay where they are when their line changes shape", () => {
  const editor = open();
  const junction = () => endPoint(editor.getState().document.connections[1].from, editor.layout);
  const before = junction();
  select(editor, "b");
  editor.nudge({ x: 150, y: 0 });
  assert.ok(Math.abs(junction().x - before.x) < 0.5);
});

test("a line that another one branches from is kept, and the user is told why", () => {
  takeToasts();
  const editor = open();
  select(editor, "main");
  editor.deleteSelected();
  assert.ok(idsIn(editor).includes("main"));
  assert.match(takeToasts().join(), /branch from it/);
  select(editor, "main", "branch");
  editor.deleteSelected();
  assert.deepEqual(idsIn(editor), ["a", "b", "c"]);
  assert.deepEqual(takeToasts(), []);
});

test("a line can be deleted together with everything that branches from it, as one step", () => {
  const editor = open({
    components: [...CONTENT.components, box("d", 600, 150)],
    connections: [...CONTENT.connections, { id: "twig", from: tap("branch", 0.5), to: at("d", "left") }],
  });
  select(editor, "main");
  editor.deleteSelected();
  const { label, run } = toasts.at(-1).action;
  assert.equal(label, "Delete 3 lines");
  takeToasts();
  run();
  assert.deepEqual([idsIn(editor), takeToasts()], [["a", "b", "c", "d"], []]);
  editor.undo();
  assert.deepEqual(idsIn(editor), ["a", "b", "c", "d", "main", "branch", "twig"]);
});

test("deleting a widget joins the lines that met at its connection", () => {
  const editor = open();
  select(editor, "b");
  editor.deleteSelected();
  const { connections } = editor.getState().document;
  assert.equal(connections.length, 1);
  assert.deepEqual([connections[0].from.widgetId, connections[0].to.widgetId].sort(), ["a", "c"]);
});

test("copied parts can be pasted into another schematic, and cut parts return to their place", () => {
  const source = open(),
    target = open({});
  select(source, "a", "b");
  source.cutSelected();
  assert.deepEqual(idsIn(source), ["c"]);
  target.paste();
  assert.deepEqual(
    target.selectedWidgets.map((w) => w.x),
    [0, 400],
  );
  assert.equal(target.selectedConnections.length, 1);
  target.paste();
  assert.deepEqual(
    target.selectedWidgets.map((w) => w.x),
    [20, 420],
  );
});

test("view mode ignores ordinary text and cancelling a paste leaves the schematic unchanged", async () => {
  const target = open({});
  const text = await encodeBlueprint(saveDocument(open().getState().document));
  const center = { x: 100, y: 200 };
  const requests = [];
  const confirmPaste = (paste) => requests.push(paste);
  takeToasts();
  await target.pasteText("ordinary text", center, { confirmPaste });
  assert.equal(requests.length, 0);
  await target.pasteText(text, center, { confirmPaste });
  assert.equal(requests.length, 1);
  requests.pop();
  assert.equal(target.getState().isEditing, false);
  assert.deepEqual(idsIn(target), []);
  assert.deepEqual(takeToasts(), []);
});

test("parts copied in another window are pasted in the middle of the view, and damaged ones are refused", async () => {
  const { document } = open().getState();
  const text = await encodeBlueprint(saveDocument({ ...document, widgets: document.widgets.map((w) => ({ ...w, label: "Düse 🚀" })) }));
  const target = open({});
  takeToasts();
  let confirm;
  await target.pasteText(`${text}\n`, { x: 1000, y: 1000 }, { confirmPaste: (paste) => (confirm = paste) });
  assert.deepEqual(idsIn(target), []);
  assert.deepEqual(takeToasts(), []);
  await confirm();
  assert.equal(target.getState().isEditing, true);
  assert.deepEqual(
    target.selectedWidgets.map(({ x, y, label }) => [x, y, label]),
    [
      [760, 820, "Düse 🚀"],
      [1160, 820, "Düse 🚀"],
      [960, 1120, "Düse 🚀"],
    ],
  );
  assert.equal(target.selectedConnections.length, 2);
  await target.pasteText(text, { x: 0, y: 0 });
  assert.equal(target.selectedWidgets[0].x, 780);

  const other = open({});
  other.setEditing(true);
  for (const damaged of [text.slice(0, -20), "praxis0:", "praxis0:%%%"]) {
    await other.pasteText(damaged, { x: 0, y: 0 });
    assert.deepEqual(idsIn(other), []);
    assert.match(takeToasts().join(), /damaged/);
  }
  await other.pasteText(null, { x: 0, y: 0 });
  assert.match(takeToasts().join(), /last copy from this window.*blocked/);
});

test("changes are saved, and a failed save is reported until a retry works", async () => {
  const results = [
      { ok: false, error: "Offline" },
      { ok: true, value: "2" },
    ],
    saved = [];
  const editor = open(CONTENT, async (content) => (saved.push(content), results.shift()));
  select(editor, "a");
  editor.edit({ label: "Tank" });
  editor.flush();
  await pause();
  assert.equal(editor.getState().saveError, "Offline");
  assert.equal(toasts.at(-1).text, "Offline");
  toasts.at(-1).action.run();
  await pause();
  assert.equal(editor.getState().saveError, null);
  assert.deepEqual(takeToasts(), ["Offline", "Schematic saved."]);
  assert.deepEqual(
    saved.map((content) => content.components[0].label),
    ["Tank", "Tank"],
  );
});

test("a newer version from the server replaces the content, but never unsaved changes", async () => {
  const editor = open();
  const newer = (updatedAt) => ({ content: { components: [box("z", 0, 0)] }, updatedAt });
  editor.receive(newer("0"));
  assert.ok(idsIn(editor).includes("a"), "older than what is shown");
  select(editor, "a");
  editor.edit({ label: "Mine" });
  editor.receive(newer("3"));
  assert.equal(editor.selectedWidgets[0].label, "Mine");
  editor.flush();
  await pause();
  takeToasts();
  editor.receive(newer("3"));
  assert.deepEqual(idsIn(editor), ["z"]);
  assert.ok(!editor.canUndo);
  assert.deepEqual(takeToasts(), [], "nothing is lost while only viewing");
  editor.setEditing(true);
  editor.receive({ content: { components: [box("y", 0, 0), { kind: "?" }] }, updatedAt: "4" });
  assert.match(takeToasts().join(), /1 item could not be read.*changed elsewhere/);
});

test("a newer version from the server waits while something is dragged, because dropping it would bring the old one back", () => {
  const editor = open();
  const newer = { content: { components: [box("z", 0, 0)] }, updatedAt: "3" };
  editor.showPreview(editor.getState().document);
  editor.receive(newer);
  assert.ok(idsIn(editor).includes("a"));
  editor.clearPreview();
  editor.receive(newer);
  assert.deepEqual(idsIn(editor), ["z"]);
});

test("saving goes on after an unexpected error", async () => {
  const saved = [];
  const saver = new Saver(
    async (value) => (saved.push(value), value),
    (value) => {
      if (value === "first") throw new Error("unexpected");
    },
  );
  saver.schedule("first", 1000);
  await assert.rejects(saver.flush());
  assert.ok(!saver.isBusy);
  saver.schedule("second", 1000);
  await saver.flush();
  assert.deepEqual(saved, ["first", "second"]);
});

test("a save tells which version it is based on", async () => {
  const versions = [];
  const editor = open({ ...CONTENT, saveId: "first" }, async (_, version) => (versions.push(version), { ok: true, value: "2" }));
  const save = async () => {
    select(editor, editor.getState().document.widgets[0].id);
    editor.nudge({ x: 1, y: 0 });
    editor.flush();
    await pause();
  };
  await save();
  editor.receive({ content: { ...CONTENT, saveId: "second" }, updatedAt: "3" });
  await save();
  assert.deepEqual(
    versions.map(({ openedSaveId }) => openedSaveId),
    ["first", "second"],
  );
  assert.equal(new Set(versions.map(({ editor }) => editor)).size, 1);
});

test("only the latest version is saved when several arrive during a save", async () => {
  const saved = [],
    reported = [];
  let finish;
  const saver = new Saver(
    (value) => (saved.push(value), new Promise((resolve) => (finish = resolve))),
    (result) => reported.push(result),
  );
  saver.schedule("first");
  void saver.flush();
  saver.schedule("second");
  saver.schedule("third");
  assert.ok(saver.isBusy);
  finish("one");
  await pause();
  finish("three");
  await pause();
  assert.deepEqual([saved, reported, saver.isBusy], [["first", "third"], ["three"], false]);
});

const LAYOUT = { root: { type: "branch", data: [] }, width: 800, height: 600, orientation: "HORIZONTAL" };
const chart = (id) => ({ kind: "chart", id, x: 0, y: 0 });
const openGrid = (content, save = async () => ({ ok: true, value: "2" })) =>
  new SchematicEditor({ content, updatedAt: "1" }, save, (toast) => toasts.push(toast), "grid");

test("adding a tile and giving it a place is one step, and both are saved", async () => {
  const saved = [];
  const editor = openGrid({ components: [chart("a")], layout: LAYOUT }, async (content) => (saved.push(content), { ok: true, value: "2" }));
  editor.setEditing(true);
  const placed = { ...LAYOUT, width: 900 };
  const stop = editor.subscribe(() => {
    const { document } = editor.getState();
    if (document.widgets.length === 2 && document.layout !== placed) editor.amend({ ...document, layout: placed });
  });
  editor.select(new Set(["a"]));
  editor.duplicateSelected();
  editor.flush();
  await pause();
  assert.deepEqual([saved.at(-1).components.length, saved.at(-1).layout], [2, placed]);
  stop();
  editor.undo();
  assert.deepEqual([idsIn(editor), editor.getState().document.layout], [["a"], LAYOUT]);
  assert.ok(!editor.canUndo);
});

test("the layout of a grid survives every other change, and a damaged one is left out", () => {
  const editor = openGrid({ components: [chart("a"), chart("b")], layout: LAYOUT });
  editor.edit({ label: "Tank" }, new Set(["a"]));
  editor.select(new Set(["b"]));
  editor.deleteSelected();
  assert.deepEqual(saveDocument(editor.getState().document).layout, LAYOUT);
  assert.ok(!("layout" in openGrid({ layout: "damaged" }).getState().document));
});

test("a grid only takes charts from a schematic", async () => {
  takeToasts();
  const schematic = open({ components: [box("a", 0, 0), chart("b")] });
  schematic.selectAll();
  const text = await encodeBlueprint(saveDocument(schematic.getState().document));
  const grid = openGrid({});
  grid.setEditing(true);
  await grid.pasteText(text, { x: 0, y: 0 });
  assert.deepEqual(
    grid.getState().document.widgets.map(({ kind }) => kind),
    ["chart"],
  );
  assert.deepEqual(takeToasts(), ["Only charts can be added to a grid."]);
});

test("state transitions notify subscribers once without intermediate frames", () => {
  const editor = open();
  editor.setEditing(true);
  select(editor, "a");
  let notifications = 0;
  const stop = editor.subscribe(() => notifications++);
  const count = (run) => {
    notifications = 0;
    run();
    return notifications;
  };
  assert.equal(count(() => editor.setEditing(false)), 1);
  assert.deepEqual([editor.getState().isEditing, editor.getState().selectedIds.size], [false, 0]);
  editor.setEditing(true);
  assert.equal(count(() => editor.connect(at("a", "top"), at("c", "left"))), 1);
  assert.equal(count(() => editor.undo()), 1);
  assert.equal(count(() => editor.redo()), 1);
  assert.equal(count(() => editor.deleteSelected()), 1);
  stop();
});
