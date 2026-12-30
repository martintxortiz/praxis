import assert from "node:assert/strict";
import { test } from "node:test";
import { horizontalEdgeAt, trackDrag } from "./drag.ts";

const NO_KEYS = { shiftKey: false, ctrlKey: false, metaKey: false, altKey: false };

function setupBrowser(t) {
  const before = { window: globalThis.window, document: globalThis.document };
  t.after(() => {
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) delete globalThis[name];
      else globalThis[name] = value;
    }
  });

  const win = Object.assign(new EventTarget(), { innerWidth: 1000, innerHeight: 600 });
  const doc = Object.assign(new EventTarget(), {
    pointerLockElement: null,
    exitCalls: 0,
    exitPointerLock() {
      doc.exitCalls++;
      if (doc.pointerLockElement !== null) {
        doc.pointerLockElement = null;
        doc.dispatchEvent(new Event("pointerlockchange"));
      }
    },
  });

  globalThis.window = win;
  globalThis.document = doc;

  const send = (type, values = {}) => win.dispatchEvent(Object.assign(new Event(type), NO_KEYS, values));
  const move = (clientX, clientY, extra = {}) => send("mousemove", { clientX, clientY, movementX: 0, movementY: 0, ...extra });
  const up = () => send("mouseup");
  const key = (type, keyName, extra = {}) => send(type, { key: keyName, ...extra });
  return { win, doc, move, up, key };
}

test("horizontalEdgeAt reports the left or right edge only when moving outward", () => {
  assert.equal(horizontalEdgeAt(500, 10, 1000), null);
  assert.equal(horizontalEdgeAt(994, 10, 1000), null);
  assert.equal(horizontalEdgeAt(995, 10, 1000), "right");
  assert.equal(horizontalEdgeAt(999, 10, 1000), "right");
  assert.equal(horizontalEdgeAt(999, -5, 1000), null);
  assert.equal(horizontalEdgeAt(5, -10, 1000), null);
  assert.equal(horizontalEdgeAt(4, -10, 1000), "left");
  assert.equal(horizontalEdgeAt(0, -10, 1000), "left");
  assert.equal(horizontalEdgeAt(0, 5, 1000), null);
  assert.equal(horizontalEdgeAt(999, 0, 1000), null);
  assert.equal(horizontalEdgeAt(0, -5, 0), null);
});

test("pointer lock engages at the edge, unlocks when pulled back inward, and re-locks on return", (t) => {
  const { win, doc, move, up } = setupBrowser(t);
  let lockRequests = 0;
  const target = {
    requestPointerLock() {
      lockRequests++;
      doc.pointerLockElement = target;
      doc.dispatchEvent(new Event("pointerlockchange"));
    },
  };

  const seen = [];
  let dropped = false;
  let cancelled = false;
  const start = { clientX: 900, clientY: 100, ...NO_KEYS };
  const stop = trackDrag(
    start,
    {
      move: (pointer) => seen.push(pointer.clientX),
      drop: () => {
        dropped = true;
        stop();
      },
      cancel: () => {
        cancelled = true;
        stop();
      },
    },
    { lock: { target, edge: (clientX, deltaX) => horizontalEdgeAt(clientX, deltaX, win.innerWidth) } },
  );

  // Moving across the screen stays unlocked.
  move(940, 100);
  move(980, 100);
  assert.equal(lockRequests, 0);
  assert.equal(doc.pointerLockElement, null);

  // Reaching the right edge locks the pointer.
  move(998, 100);
  assert.equal(lockRequests, 1);
  assert.equal(doc.pointerLockElement, target);

  // Pushing further right continues infinitely via movementX (far past viewport width).
  move(998, 100, { movementX: 150 });
  move(998, 100, { movementX: 450 });
  // A tiny inward jitter does not prematurely unlock.
  move(998, 100, { movementX: -2 });
  assert.equal(doc.pointerLockElement, target);

  // Pulling further left unlocks so the real cursor moves back freely without cancelling the drag.
  move(998, 100, { movementX: -5 });
  assert.equal(doc.pointerLockElement, null);
  assert.equal(cancelled, false);

  // Moving back into the middle of the screen and nudging right must not re-lock even though virtualX exceeds innerWidth.
  move(500, 100);
  move(520, 100);
  assert.equal(lockRequests, 1);
  assert.equal(doc.pointerLockElement, null);

  // Pushing all the way back to the right edge locks again.
  move(998, 100);
  assert.equal(lockRequests, 2);
  assert.equal(doc.pointerLockElement, target);
  move(998, 100, { movementX: 30 });

  assert.deepEqual(seen, [940, 980, 998, 1148, 1598, 1596, 1591, 1093, 1113, 1591, 1621]);

  up();
  assert.equal(dropped, true);
  assert.equal(cancelled, false);
  assert.equal(doc.pointerLockElement, null);
});

test("pulling back from the left edge unlocks and moves right normally", (t) => {
  const { win, doc, move, up } = setupBrowser(t);
  const target = {
    requestPointerLock() {
      doc.pointerLockElement = target;
      doc.dispatchEvent(new Event("pointerlockchange"));
    },
  };

  const seen = [];
  const start = { clientX: 20, clientY: 100, ...NO_KEYS };
  const stop = trackDrag(
    start,
    {
      move: (pointer) => seen.push(pointer.clientX),
      drop: () => stop(),
      cancel: () => stop(),
    },
    { lock: { target, edge: (clientX, deltaX) => horizontalEdgeAt(clientX, deltaX, win.innerWidth) } },
  );

  move(2, 100);
  assert.equal(doc.pointerLockElement, target);
  move(2, 100, { movementX: -50 });
  move(2, 100, { movementX: 6 });
  assert.equal(doc.pointerLockElement, null);
  move(22, 100);
  assert.deepEqual(seen, [2, -48, -42, -22]);
  up();
});

test("a single warp spike right after pointer lock engages is ignored", (t) => {
  const { win, doc, move, up } = setupBrowser(t);
  const target = {
    requestPointerLock() {
      doc.pointerLockElement = target;
      doc.dispatchEvent(new Event("pointerlockchange"));
    },
  };

  const seen = [];
  const start = { clientX: 980, clientY: 100, ...NO_KEYS };
  const stop = trackDrag(
    start,
    {
      move: (pointer) => seen.push(pointer.clientX),
      drop: () => stop(),
      cancel: () => stop(),
    },
    { lock: { target, edge: (clientX, deltaX) => horizontalEdgeAt(clientX, deltaX, win.innerWidth) } },
  );

  move(999, 100);
  // Zero movement does not consume the warp-spike guard.
  move(999, 100, { movementX: 0, movementY: 0 });
  // Huge browser cursor-warp jump on the first non-zero locked event is discarded.
  move(999, 100, { movementX: -450, movementY: 0 });
  // Subsequent movement works normally, including large fast drags.
  move(999, 100, { movementX: 25, movementY: 0 });
  move(999, 100, { movementX: 250, movementY: 0 });
  assert.deepEqual(seen, [999, 999, 1024, 1274]);
  up();
});

test("releasing Shift during a pointer-locked drag clears the held modifier once motion passes tolerance", (t) => {
  const { win, doc, move, up, key } = setupBrowser(t);
  const target = {
    requestPointerLock() {
      doc.pointerLockElement = target;
      doc.dispatchEvent(new Event("pointerlockchange"));
    },
  };

  const shifts = [];
  const start = { clientX: 980, clientY: 100, ...NO_KEYS };
  const stop = trackDrag(
    start,
    {
      move: (pointer) => shifts.push([pointer.clientX, pointer.shiftKey]),
      drop: () => stop(),
      cancel: () => stop(),
    },
    { lock: { target, edge: (clientX, deltaX) => horizontalEdgeAt(clientX, deltaX, win.innerWidth) } },
  );

  move(999, 100, { shiftKey: true });
  move(999, 100, { movementX: 10, shiftKey: true });
  key("keyup", "Shift", { shiftKey: false });
  // Small tremble stays shifted.
  move(999, 100, { movementX: 2, shiftKey: false });
  // Moving further via movementX clears the held modifier even though clientX is frozen.
  move(999, 100, { movementX: 5, shiftKey: false });
  assert.deepEqual(shifts, [
    [999, true],
    [1009, true],
    [1011, true],
    [1016, false],
  ]);
  up();
});

test("external pointer lock exit cancels the drag", (t) => {
  const { win, doc, move } = setupBrowser(t);
  const target = {
    requestPointerLock() {
      doc.pointerLockElement = target;
      doc.dispatchEvent(new Event("pointerlockchange"));
    },
  };

  let cancelled = false;
  const start = { clientX: 980, clientY: 100, ...NO_KEYS };
  const stop = trackDrag(
    start,
    {
      move: () => {},
      drop: () => stop(),
      cancel: () => {
        cancelled = true;
        stop();
      },
    },
    { lock: { target, edge: (clientX, deltaX) => horizontalEdgeAt(clientX, deltaX, win.innerWidth) } },
  );

  move(999, 100);
  assert.equal(doc.pointerLockElement, target);

  // Browser unlocks pointer when the user presses Escape.
  doc.pointerLockElement = null;
  doc.dispatchEvent(new Event("pointerlockchange"));
  assert.equal(cancelled, true);
});

test("pulling back before an async lock resolves cancels the pending lock without trapping the cursor", async (t) => {
  const { win, doc, move, up } = setupBrowser(t);
  let resolveLock;
  const target = {
    requestPointerLock() {
      return new Promise((resolve) => {
        resolveLock = () => {
          doc.pointerLockElement = target;
          doc.dispatchEvent(new Event("pointerlockchange"));
          resolve();
        };
      });
    },
  };

  let cancelled = false;
  const start = { clientX: 980, clientY: 100, ...NO_KEYS };
  const stop = trackDrag(
    start,
    {
      move: () => {},
      drop: () => stop(),
      cancel: () => {
        cancelled = true;
        stop();
      },
    },
    { lock: { target, edge: (clientX, deltaX) => horizontalEdgeAt(clientX, deltaX, win.innerWidth) } },
  );

  move(999, 100);
  // Pull left before the async lock completes.
  move(985, 100);
  resolveLock();
  await Promise.resolve();
  assert.equal(doc.pointerLockElement, null);
  assert.equal(cancelled, false);
  up();
});

test("releasing before an async pointer lock resolves exits the lock as soon as it settles", async (t) => {
  const { win, doc, move, up } = setupBrowser(t);
  let resolveLock;
  const target = {
    requestPointerLock() {
      return new Promise((resolve) => {
        resolveLock = () => {
          doc.pointerLockElement = target;
          doc.dispatchEvent(new Event("pointerlockchange"));
          resolve();
        };
      });
    },
  };

  const start = { clientX: 980, clientY: 100, ...NO_KEYS };
  const stop = trackDrag(
    start,
    {
      move: () => {},
      drop: () => stop(),
      cancel: () => stop(),
    },
    { lock: { target, edge: (clientX, deltaX) => horizontalEdgeAt(clientX, deltaX, win.innerWidth) } },
  );

  move(999, 100);
  up();
  assert.equal(doc.pointerLockElement, null);

  resolveLock();
  await Promise.resolve();
  assert.equal(doc.pointerLockElement, null);
  assert.equal(doc.exitCalls, 1);
});

test("dragging falls back to client coordinates when pointer lock rejects", async (t) => {
  const { win, doc, move, up } = setupBrowser(t);
  const target = {
    requestPointerLock() {
      return Promise.reject(new Error("Pointer lock denied"));
    },
  };

  const seen = [];
  const start = { clientX: 980, clientY: 100, ...NO_KEYS };
  const stop = trackDrag(
    start,
    {
      move: (pointer) => seen.push(pointer.clientX),
      drop: () => stop(),
      cancel: () => stop(),
    },
    { lock: { target, edge: (clientX, deltaX) => horizontalEdgeAt(clientX, deltaX, win.innerWidth) } },
  );

  move(999, 100);
  await Promise.resolve();
  move(950, 100);
  assert.equal(doc.pointerLockElement, null);
  assert.deepEqual(seen, [999, 950]);
  up();
});
