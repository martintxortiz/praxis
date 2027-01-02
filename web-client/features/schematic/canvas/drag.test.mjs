import assert from "node:assert/strict";
import { test } from "node:test";
import { lockPointer, trackDrag } from "./drag.ts";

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

// Starts a drag that is locked from its first move, like the one of a number field.
function dragLocked({ doc }, { grant = "now" } = {}) {
  const seen = [];
  const drag = { seen, lost: 0, dropped: 0, target: undefined, settle: undefined };
  const lock = () => {
    doc.pointerLockElement = drag.target;
    doc.dispatchEvent(new Event("pointerlockchange"));
  };
  drag.target = {
    requestPointerLock() {
      if (grant === "never") return Promise.reject(new Error("Pointer lock denied"));
      if (grant === "now") return lock();
      drag.settle = lock;
    },
  };
  let unlock;
  const finish = () => {
    stop();
    unlock?.();
  };
  const stop = trackDrag(
    { clientX: 980, clientY: 100, ...NO_KEYS },
    {
      move(pointer) {
        unlock ??= lockPointer(drag.target, () => {
          drag.lost++;
          finish();
        });
        seen.push([pointer.clientX, pointer.shiftKey]);
      },
      drop() {
        drag.dropped++;
        finish();
      },
      cancel: finish,
    },
  );
  return drag;
}

test("a locked drag goes on past the edge of the screen, and ends its lock on release", (t) => {
  const browser = setupBrowser(t);
  const { doc, move, up } = browser;
  const drag = dragLocked(browser);
  move(990, 100);
  assert.equal(doc.pointerLockElement, drag.target);
  move(990, 100, { movementX: 150 });
  move(990, 100, { movementX: 450 });
  move(990, 100, { movementX: -30 });
  up();
  assert.deepEqual(
    drag.seen.map(([x]) => x),
    [990, 1140, 1590, 1560],
  );
  assert.equal(doc.pointerLockElement, null);
  assert.deepEqual([drag.dropped, drag.lost], [1, 0]);
});

test("the jump of the pointer right after a lock does not count", (t) => {
  const browser = setupBrowser(t);
  const drag = dragLocked(browser);
  browser.move(990, 100);
  browser.move(990, 100);
  browser.move(990, 100, { movementX: -450 });
  browser.move(990, 100, { movementX: 25 });
  browser.move(990, 100, { movementX: 250 });
  assert.deepEqual(
    drag.seen.map(([x]) => x),
    [990, 990, 1015, 1265],
  );
  browser.up();
});

test("Shift counts until the pointer moves on after its release, also under a lock", (t) => {
  const browser = setupBrowser(t);
  const drag = dragLocked(browser);
  browser.move(990, 100, { shiftKey: true });
  browser.move(990, 100, { movementX: 10, shiftKey: true });
  browser.key("keyup", "Shift");
  browser.move(990, 100, { movementX: 2 });
  browser.move(990, 100, { movementX: 5 });
  assert.deepEqual(drag.seen, [
    [990, true],
    [1000, true],
    [1002, true],
    [1007, false],
  ]);
  browser.up();
});

test("a lock that the user ends cancels the drag", (t) => {
  const browser = setupBrowser(t);
  const { doc, move, up } = browser;
  const drag = dragLocked(browser);
  move(990, 100);
  doc.exitPointerLock();
  move(500, 100);
  up();
  assert.deepEqual([drag.lost, drag.dropped, drag.seen.length], [1, 0, 1]);
});

test("a lock that arrives after the release ends at once", (t) => {
  const browser = setupBrowser(t);
  const { doc, move, up } = browser;
  const drag = dragLocked(browser, { grant: "late" });
  move(990, 100);
  up();
  assert.equal(doc.exitCalls, 0);
  drag.settle();
  assert.equal(doc.pointerLockElement, null);
  assert.deepEqual([drag.lost, doc.exitCalls], [0, 1]);
});

test("the end of an earlier lock does not cancel a drag that waits for its own", (t) => {
  const browser = setupBrowser(t);
  const { doc, move, up } = browser;
  const drag = dragLocked(browser, { grant: "late" });
  move(990, 100);
  doc.dispatchEvent(new Event("pointerlockchange"));
  assert.equal(drag.lost, 0);
  drag.settle();
  assert.equal(doc.pointerLockElement, drag.target);
  up();
});

test("a drag goes on with the normal pointer when the browser refuses the lock", async (t) => {
  const browser = setupBrowser(t);
  const drag = dragLocked(browser, { grant: "never" });
  browser.move(999, 100);
  await Promise.resolve();
  browser.move(950, 100);
  browser.up();
  assert.deepEqual(
    drag.seen.map(([x]) => x),
    [999, 950],
  );
  assert.deepEqual([drag.dropped, drag.lost], [1, 0]);
});
