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
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  return sockets;
}

/** Returns a function that moves the timers and the clock that measures the age of values. */
function fakeClock(t) {
  let now = 0;
  t.mock.method(performance, "now", () => now);
  return (ms) => {
    now += ms;
    t.mock.timers.tick(ms);
  };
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

test("a silent connection is replaced, and its last values stay", (t) => {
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
  assert.deepEqual(seen, [1]);

  sockets[0].receive({ values: { a: 2 } }); // too late
  sockets[0].onclose();
  assert.equal(source.latest("a"), 1);
  t.mock.timers.tick(1000);
  assert.equal(sockets.length, 2);
  sockets[1].onopen();
  assert.deepEqual(sockets[1].sent, [{ channels: ["a"] }]);
  assert.deepEqual(states, ["connected", "disconnected", "connecting", "connected"]);
});

test("a value that is not updated becomes stale, with or without a connection, and stays available", (t) => {
  const sockets = fakeSockets(t);
  const wait = fakeClock(t);
  const source = createLiveSource("ws://api");
  const seen = [];
  source.subscribe("a", () => seen.push([source.latest("a"), source.isStale("a")]));
  source.subscribe("b", () => {});
  assert.equal(source.isStale("a"), false); // empty, not stale
  sockets[0].onopen();
  sockets[0].receive({ values: { a: 1, b: 1 } });
  for (let second = 0; second < 6; second++) {
    wait(1000);
    sockets[0].receive({ values: { b: 1 } }); // the same value again is an update too
  }
  assert.equal(source.state(), "connected");
  assert.deepEqual([source.isStale("a"), source.isStale("b")], [true, false]);
  sockets[0].receive({ values: { a: 2 } });
  assert.deepEqual(seen, [[1, false], [1, true], [2, false]]);

  sockets[0].onclose();
  assert.equal(source.isStale("a"), false); // only its age counts
  wait(5000);
  assert.deepEqual(seen.slice(3), [[2, true]]);

  // A new connection starts with the last values that the API has, which can be old.
  sockets.at(-1).onopen();
  sockets.at(-1).receive({ values: { a: 2, b: 3 }, ages: { a: 60_000, b: 4000 } });
  assert.deepEqual([source.isStale("a"), source.isStale("b")], [true, false]);
  wait(1000);
  assert.equal(source.isStale("b"), true);
});

test("every listener hears once about its own time without new values", (t) => {
  const sockets = fakeSockets(t);
  const wait = fakeClock(t);
  const source = createLiveSource("ws://api");
  const calls = { fast: 0, slow: 0, never: 0 };
  source.subscribe("a", () => calls.fast++, 1000);
  source.subscribe("a", () => calls.slow++, 30_000);
  source.subscribe("a", () => calls.never++, Infinity);
  sockets[0].onopen();
  sockets[0].receive({ values: { a: 1 } });
  for (let i = 0; i < 10; i++) wait(500);
  assert.deepEqual(calls, { fast: 2, slow: 1, never: 1 });
  assert.deepEqual([source.isStale("a", 1000), source.isStale("a", 30_000)], [true, false]);
  for (let i = 0; i < 100; i++) wait(500);
  assert.deepEqual(calls, { fast: 2, slow: 2, never: 1 });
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

test("keeps the last events, also without a connection", (t) => {
  const sockets = fakeSockets(t);
  const source = createLiveSource("ws://api");
  let changes = 0;
  source.onEventsChange(() => changes++);
  assert.deepEqual(source.events(), []);
  sockets[0].onopen();
  sockets[0].receive({ values: {}, events: [{ id: "a", system: "Praxis", level: "critical", text: "No", start: 1, end: null }], systems: ["Fuel", 1] });
  const events = source.events();
  sockets[0].receive({ values: {} });
  sockets[0].onclose();
  assert.equal(source.events(), events);
  assert.deepEqual([events.length, changes, source.systems()], [1, 1, ["Fuel"]]);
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
