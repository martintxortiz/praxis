import assert from "node:assert/strict";
import { test } from "node:test";
import { createLiveSource } from "./live.ts";

/** Replaces the browser's WebSocket and lets the test act as the API. */
function fakeSockets(t) {
  const sockets = [];
  globalThis.WebSocket = class {
    sent = [];
    constructor(url) {
      this.url = url;
      sockets.push(this);
    }
    send(message) {
      this.sent.push(JSON.parse(message));
    }
    close() {
      this.isClosed = true;
    }
    receive(message) {
      this.onmessage({ data: JSON.stringify(message) });
    }
  };
  t.mock.timers.enable({ apis: ["setTimeout"] });
  return sockets;
}

test("asks for the channels that are listened to, once for all of them", async (t) => {
  const sockets = fakeSockets(t);
  const source = createLiveSource("ws://api");
  assert.equal(sockets.length, 0);
  let calls = 0;
  const stopA = source.subscribe("a", () => calls++);
  source.subscribe("b", () => {});
  assert.equal(sockets.length, 1);
  sockets[0].onopen();
  await null;
  assert.deepEqual(sockets[0].sent.at(-1), { channels: ["a", "b"] });

  sockets[0].receive({ values: { a: 1, other: 5, b: [2] } });
  assert.deepEqual([source.latest("a"), source.latest("other"), source.latest("b"), calls], [1, undefined, undefined, 1]);
  const revision = source.revision();
  sockets[0].receive({ values: { a: 2 }, peaks: { a: [[5, 9], [6], "?"] } });
  assert.notEqual(source.revision(), revision);
  assert.deepEqual(source.peaks("a"), [[5, 9]]);
  sockets[0].receive({ values: { a: 3 } });
  assert.deepEqual(source.peaks("a"), []);
  sockets[0].onmessage({ data: "not json" });
  assert.ok(source.bytes("received") > 0 && source.bytes("sent") > 0);

  stopA();
  await null;
  assert.deepEqual(sockets[0].sent.at(-1), { channels: ["b"] });
  assert.equal(source.latest("a"), undefined);
});

test("a silent connection is replaced, and its values are not shown anymore", (t) => {
  const sockets = fakeSockets(t);
  const source = createLiveSource("ws://api");
  const seen = [];
  const states = [];
  source.onStateChange(() => states.push(source.state()));
  source.subscribe("a", () => seen.push(source.latest("a")));
  sockets[0].onopen();
  sockets[0].receive({ values: { a: 1 } });
  t.mock.timers.tick(4000);
  sockets[0].receive({ values: {} });
  t.mock.timers.tick(4000);
  assert.equal(source.state(), "connected");
  t.mock.timers.tick(1000);
  assert.ok(sockets[0].isClosed);
  assert.deepEqual(seen, [1, undefined]);

  sockets[0].receive({ values: { a: 2 } }); // too late
  sockets[0].onclose();
  assert.equal(source.latest("a"), undefined);
  t.mock.timers.tick(1000);
  assert.equal(sockets.length, 2);
  sockets[1].onopen();
  assert.deepEqual(sockets[1].sent, [{ channels: ["a"] }]);
  assert.deepEqual(states, ["connected", "disconnected", "connecting", "connected"]);
});

test("tells when a device added channels to the tree", (t) => {
  const sockets = fakeSockets(t);
  const source = createLiveSource("ws://api");
  let changes = 0;
  source.onTreeChange(() => changes++);
  sockets[0].onopen();
  sockets[0].receive({ values: {} });
  sockets[0].receive({ values: {}, treeChanged: true });
  assert.equal(changes, 1);

  sockets[0].onclose();
  t.mock.timers.tick(1000);
  sockets[1].onopen(); // it could have missed one
  assert.equal(changes, 2);
});

test("switches cleanly to another URL", async (t) => {
  const sockets = fakeSockets(t);
  const source = createLiveSource();
  const stateUpdates = [];
  source.onStateChange(() => stateUpdates.push([source.url, source.state()]));
  source.subscribe("a", () => {});
  assert.equal(sockets.length, 0);

  source.setUrl("wss://api.atalase.tech/api/v1/ws/live");
  assert.equal(sockets.length, 1);
  assert.equal(sockets[0].url, "wss://api.atalase.tech/api/v1/ws/live");
  sockets[0].onopen();
  await null;
  assert.deepEqual(sockets[0].sent.at(-1), { channels: ["a"] });

  // Setting the same URL is a no-op.
  source.setUrl("wss://api.atalase.tech/api/v1/ws/live");
  assert.equal(sockets.length, 1);

  // Switching to a different URL closes the previous socket and connects to the new one.
  source.setUrl("wss://api2.atalase.tech/api/v1/ws/live");
  assert.ok(sockets[0].isClosed);
  assert.equal(sockets.length, 2);
  assert.equal(sockets[1].url, "wss://api2.atalase.tech/api/v1/ws/live");
  assert.ok(stateUpdates.some(([url]) => url === "wss://api.atalase.tech/api/v1/ws/live"));
});
