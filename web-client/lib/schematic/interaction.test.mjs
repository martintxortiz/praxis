import assert from "node:assert/strict";
import test from "node:test";
import {
  createHistory,
  createLatestSaver,
  pushHistory,
  redoHistory,
  startWindowDrag,
  undoHistory,
} from "./index.ts";

test("undo/redo history supports coalescing, redo clearing, and past limit cap", () => {
  let h = createHistory(["v0"]);
  assert.equal(undoHistory(h), null);
  assert.equal(redoHistory(h), null);

  h = pushHistory(h, ["v1"], { now: 1000 });
  h = pushHistory(h, ["v2"], { now: 2000 });
  h = undoHistory(h);
  assert.deepEqual(h.present, ["v1"]);
  h = undoHistory(h);
  assert.deepEqual(h.present, ["v0"]);
  assert.equal(undoHistory(h), null);

  h = redoHistory(h);
  assert.deepEqual(h.present, ["v1"]);
  h = pushHistory(h, ["v3"], { now: 3000 });
  assert.equal(redoHistory(h), null);

  h = pushHistory(h, ["n1"], { group: "nudge:a", now: 4000, coalesceMs: 500 });
  h = pushHistory(h, ["n2"], { group: "nudge:a", now: 4100, coalesceMs: 500 });
  h = pushHistory(h, ["n3"], { group: "nudge:a", now: 4200, coalesceMs: 500 });
  assert.deepEqual(h.present, ["n3"]);
  assert.deepEqual(undoHistory(h).present, ["v3"]);

  h = pushHistory(h, ["n4"], { group: "nudge:a", now: 5000, coalesceMs: 500 });
  assert.deepEqual(undoHistory(h).present, ["n3"]);

  let capped = createHistory(0);
  for (let i = 1; i <= 5; i++) capped = pushHistory(capped, i, { limit: 3 });
  assert.deepEqual(capped.past, [2, 3, 4]);
  assert.equal(capped.present, 5);
});

test("createLatestSaver coalesces in-flight updates, flushes debounced work, and reports errors", async () => {
  const sent = [];
  const errors = [];
  let releaseFirst;
  let call = 0;

  const saver = createLatestSaver(
    (value) => {
      sent.push(value);
      call += 1;
      if (call === 1) {
        return new Promise((resolve) => {
          releaseFirst = () => resolve({ ok: true });
        });
      }
      if (call === 2) return Promise.resolve({ ok: false, error: "Boom" });
      return Promise.resolve({ ok: true });
    },
    (err) => errors.push(err),
  );

  saver.schedule("v1");
  saver.schedule("v2");
  saver.schedule("v3");
  assert.deepEqual(sent, ["v1"]);

  releaseFirst();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(sent, ["v1", "v3"]);
  assert.deepEqual(errors, ["Boom"]);

  saver.schedule("v4", 5_000);
  saver.flush();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(sent, ["v1", "v3", "v4"]);
  assert.deepEqual(errors, ["Boom", null]);
});

test("startWindowDrag handles live modifier re-emission and Escape cancellation", () => {
  const listeners = new Map();
  const prevWindow = globalThis.window;
  globalThis.window = {
    addEventListener(type, fn) {
      let set = listeners.get(type);
      if (!set) listeners.set(type, (set = new Set()));
      set.add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
  };
  const emit = (type, event) => {
    for (const fn of [...(listeners.get(type) ?? [])]) fn(event);
  };

  try {
    const moves = [];
    let ended = 0;
    let cancelled = 0;
    startWindowDrag(
      null,
      "",
      (ev) => moves.push({ x: ev.clientX, y: ev.clientY, shift: ev.shiftKey, ctrl: ev.ctrlKey }),
      () => {
        ended += 1;
      },
      {
        initialPoint: { clientX: 10, clientY: 20 },
        trackModifiers: true,
        onCancel: () => {
          cancelled += 1;
        },
      },
    );

    emit("mousemove", { clientX: 50, clientY: 60, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false });
    emit("keydown", {
      type: "keydown",
      key: "Control",
      code: "ControlLeft",
      shiftKey: false,
      ctrlKey: true,
      metaKey: false,
      altKey: false,
      preventDefault() {},
      stopPropagation() {},
    });
    assert.deepEqual(moves, [
      { x: 50, y: 60, shift: false, ctrl: false },
      { x: 50, y: 60, shift: false, ctrl: true },
    ]);

    let prevented = false;
    emit("keydown", {
      type: "keydown",
      key: "Escape",
      code: "Escape",
      shiftKey: false,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      preventDefault() {
        prevented = true;
      },
      stopPropagation() {},
    });
    assert.equal(prevented, true);
    assert.equal(cancelled, 1);
    assert.equal(ended, 0);
    assert.equal(listeners.get("mousemove")?.size ?? 0, 0);
    assert.equal(listeners.get("keydown")?.size ?? 0, 0);
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }
});
