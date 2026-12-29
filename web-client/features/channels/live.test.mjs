import assert from "node:assert/strict";
import { test } from "node:test";
import { createLiveSource } from "./live.ts";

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

test("asks for the trace of a channel only while someone wants it", async (t) => {
  const sockets = fakeSockets(t);
  const source = createLiveSource("ws://api");
  source.subscribe("a", () => {});
  const stop = source.subscribe("a", () => {}, 1000, true);
  source.subscribe("b", () => {});
  sockets[0].onopen();
  assert.deepEqual(sockets[0].sent.at(-1), { channels: ["a", "b"], traced: ["a"] });
  sockets[0].receive({ values: { a: 1, b: 1 }, traces: { a: { device: 1000000001, samples: 5, inApi: 2, toApi: "?" } } });
  const unknown = { inDevice: null, toApi: null, toViewer: null, clock: null };
  assert.deepEqual([source.trace("a"), source.trace("b")], [{ device: "1000000001", samples: 5, inApi: 2, ...unknown }, undefined]);
  await null;
  stop();
  await null;
  assert.deepEqual(sockets[0].sent.at(-1), { channels: ["a", "b"] });
});

test("a silent connection keeps its last values stale until each channel sends data again", (t) => {
  const sockets = fakeSockets(t);
  const wait = fakeClock(t);
  const source = createLiveSource("ws://api");
  const seen = [];
  const states = [];
  source.onStateChange(() => states.push(source.state()));
  source.subscribe("a", () => seen.push([source.latest("a"), source.isStale("a", 30_000)]), 30_000);
  sockets[0].onopen();
  sockets[0].receive({ values: { a: 1 } });
  wait(4000);
  sockets[0].receive({ values: {} });
  wait(4000);
  assert.equal(source.state(), "connected");
  wait(1000);
  assert.ok(sockets[0].isClosed);
  assert.deepEqual(seen, [
    [1, false],
    [1, true],
  ]);

  sockets[0].receive({ values: { a: 2 } });
  sockets[0].onclose();
  assert.equal(source.latest("a"), 1);
  t.mock.timers.tick(1000);
  assert.equal(sockets.length, 2);
  sockets[1].onopen();
  assert.deepEqual(sockets[1].sent, [{ channels: ["a"] }]);
  assert.deepEqual(states, ["connected", "disconnected", "connecting", "connected"]);
  sockets[1].receive({ values: {} });
  assert.equal(source.isStale("a", 30_000), true);
  sockets[1].receive({ values: { a: 0 } });
  assert.equal(source.isStale("a"), false);
});

test("missing and null readings are stale, while zero and false are data", (t) => {
  const sockets = fakeSockets(t);
  const source = createLiveSource("ws://api");
  source.subscribe("a", () => {});
  sockets[0].onopen();
  assert.equal(source.isStale("a"), true);
  for (const [value, stale] of [
    [false, false],
    [null, true],
    [0, false],
    ["", false],
  ]) {
    sockets[0].receive({ values: { a: value } });
    assert.equal(source.isStale("a"), stale);
  }
  sockets[0].receive({ values: { a: [1] } });
  assert.equal(source.isStale("a"), true, "an invalid update cannot leave the previous reading fresh");
  sockets[0].receive({ values: { a: 1 }, ages: { a: -1 } });
  assert.equal(source.isStale("a"), true);
});

test("a value that is not updated becomes stale, with or without a connection, and stays available", (t) => {
  const sockets = fakeSockets(t);
  const wait = fakeClock(t);
  const source = createLiveSource("ws://api");
  const seen = [];
  source.subscribe("a", () => seen.push([source.latest("a"), source.isStale("a")]));
  source.subscribe("b", () => {});
  assert.equal(source.isStale("a"), true);
  sockets[0].onopen();
  sockets[0].receive({ values: { a: 1, b: 1 } });
  for (let second = 0; second < 6; second++) {
    wait(1000);
    sockets[0].receive({ values: { b: 1 } });
  }
  assert.equal(source.state(), "connected");
  assert.deepEqual([source.isStale("a"), source.isStale("b")], [true, false]);
  sockets[0].receive({ values: { a: 2 } });
  assert.deepEqual(seen, [
    [1, false],
    [1, true],
    [2, false],
  ]);

  sockets[0].onclose();
  assert.equal(source.isStale("a"), true);
  assert.deepEqual(seen.at(-1), [2, true]);
  wait(5000);
  assert.deepEqual(seen.slice(3), [[2, true]]);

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
  const tick = () => {
    wait(500);
    sockets[0].receive({ values: {} });
  };
  for (let i = 0; i < 10; i++) tick();
  assert.deepEqual(calls, { fast: 2, slow: 1, never: 1 });
  assert.deepEqual([source.isStale("a", 1000), source.isStale("a", 30_000)], [true, false]);
  for (let i = 0; i < 100; i++) tick();
  sockets[0].onclose();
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
  sockets[1].onopen();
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

  source.setUrl("wss://api.test/api/v1/ws/live");
  assert.equal(sockets.length, 1);
  assert.equal(sockets[0].url, "wss://api.test/api/v1/ws/live");
  sockets[0].onopen();
  await null;
  assert.deepEqual(sockets[0].sent.at(-1), { channels: ["a"] });

  source.setUrl("wss://api.test/api/v1/ws/live");
  assert.equal(sockets.length, 1);

  source.setUrl("wss://api2.test/api/v1/ws/live");
  assert.ok(sockets[0].isClosed);
  assert.equal(sockets.length, 2);
  assert.equal(sockets[1].url, "wss://api2.test/api/v1/ws/live");
  assert.ok(stateUpdates.some(([url]) => url === "wss://api.test/api/v1/ws/live"));
});

test("a channel loads until the API has answered, also when it never had a value", async (t) => {
  const sockets = fakeSockets(t);
  const pass = fakeClock(t);
  const source = createLiveSource("ws://api");
  const seen = { sent: [], never: [] };
  for (const channel of ["sent", "never"]) source.subscribe(channel, () => seen[channel].push(source.isLoading(channel)));
  const loading = () => [source.isLoading("sent"), source.isLoading("never")];
  assert.deepEqual(loading(), [true, true]);
  pass(3000);
  assert.deepEqual(loading(), [true, true], "nothing was asked yet");

  sockets[0].onopen();
  await null;
  sockets[0].receive({ values: { sent: 1 }, ages: { sent: 60_000 } });
  assert.deepEqual([...loading(), source.isStale("sent")], [false, true, true]);
  pass(1500);
  sockets[0].receive({ values: {} });
  assert.deepEqual(loading(), [false, true], "this message may be older than the question");
  pass(1500);
  sockets[0].receive({ values: {} });
  assert.deepEqual(loading(), [false, false]);
  assert.deepEqual([seen.sent.at(-1), seen.never.at(-1)], [false, false], "the listeners hear about it");
});

test("nothing loads while the connection is lost", async (t) => {
  const sockets = fakeSockets(t);
  const source = createLiveSource("ws://api");
  const seen = [];
  source.subscribe("a", () => seen.push(source.isLoading("a")));
  sockets[0].onclose();
  assert.equal(source.isLoading("a"), false);
  t.mock.timers.tick(1000);
  assert.equal(source.isLoading("a"), false, "also while it tries again");
  sockets[1].onopen();
  assert.deepEqual([source.isLoading("a"), seen], [true, [false, true]]);
});
