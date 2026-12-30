import assert from "node:assert/strict";
import { test } from "node:test";
import { SpanLoader } from "../channels/span-loader.ts";
import { shown } from "../channels/shown.ts";
import { telemetry } from "../channels/telemetry.ts";
import { channelTypes } from "../channels/units.ts";
import { behindLabel, clockParts, clockTime, momentLabel, monthStart, parseMoment, previewLabel, shiftMonth } from "./labels.ts";
import { rulerOf } from "./ruler.ts";
import { timeline as page, Timeline } from "./timeline.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const NOW = Date.UTC(2026, 11, 29, 12);

function open(t) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: NOW + 200 });
  const timeline = new Timeline();
  timeline.show();
  timeline.setRange(HOUR);
  return { timeline, wait: (ms) => t.mock.timers.setTime(Date.now() + ms) };
}

test("calendar navigation preserves the day when possible and stops at the last day of shorter months", () => {
  const end = Date.UTC(2024, 0, 31);
  assert.equal(monthStart(end, -1), Date.UTC(2023, 11, 1));
  assert.equal(shiftMonth(end, 1), Date.UTC(2024, 1, 29));
  assert.equal(shiftMonth(Date.UTC(2024, 1, 29), 12), Date.UTC(2025, 1, 28));
  assert.equal(shiftMonth(end, -1), Date.UTC(2023, 11, 31));
});

test("real time ignores seeks, window drags and zoom until paused", (t) => {
  const { timeline, wait } = open(t);
  let updates = 0;
  timeline.subscribe(() => updates++);
  timeline.goTo(NOW - HOUR);
  timeline.panWindow(-HOUR);
  timeline.zoomWindow(0.5, NOW - MINUTE);
  timeline.zoomTo(NOW - HOUR, NOW - MINUTE);
  timeline.play();
  wait(5000);
  assert.deepEqual([timeline.isLive, timeline.at, timeline.isPlaying, updates], [true, null, false, 0]);
  assert.deepEqual(timeline.window, { start: NOW + 5000 - HOUR, end: NOW + 5000 });
});

test("a fixed 20 second window loops without losing elapsed time or moving either edge", (t) => {
  const { timeline, wait } = open(t);
  timeline.setRange(20_000);
  timeline.pause();
  const window = { start: NOW - 20_000, end: NOW };
  wait(60_000);
  timeline.advance(60_000);
  assert.deepEqual([timeline.window, timeline.at], [window, NOW]);
  timeline.play();
  assert.equal(timeline.at, window.start);
  timeline.advance(20_000);
  assert.equal(timeline.at, window.start);
  timeline.setSpeed(10);
  timeline.advance(6_050);
  assert.deepEqual([timeline.at, timeline.window, timeline.isPlaying], [window.start + 500, window, true]);
  timeline.pause();
  timeline.advance(1000);
  timeline.play();
  timeline.advance(100);
  assert.equal(timeline.at, window.start + 1500);
  timeline.goLive();
  assert.deepEqual([timeline.isLive, timeline.isPlaying, timeline.window.end], [true, false, NOW + 60_000]);
});

test("seeks stay inside the fixed window and its size is independent of the live range", (t) => {
  const { timeline } = open(t);
  timeline.pause();
  timeline.setRange(20_000);
  timeline.goTo(NOW - HOUR);
  assert.equal(timeline.at, NOW - 20_000);
  timeline.goTo(NOW + HOUR);
  assert.deepEqual([timeline.at, timeline.isLive], [NOW, false]);
  timeline.goLive();
  assert.deepEqual(timeline.window, { start: NOW - HOUR, end: NOW });
});

test("zooming to a part covers that part, and moves only a time that is outside", (t) => {
  const { timeline } = open(t);
  timeline.pause();
  timeline.zoomTo(NOW - 20 * MINUTE, NOW - 40 * MINUTE);
  const part = { start: NOW - 40 * MINUTE, end: NOW - 20 * MINUTE };
  assert.deepEqual([timeline.window, timeline.at], [part, part.start]);
  timeline.goTo(NOW - 25 * MINUTE);
  timeline.zoomTo(NOW - 30 * MINUTE, NOW - 22 * MINUTE);
  assert.equal(timeline.at, NOW - 25 * MINUTE);
  timeline.zoomTo(NOW - 1000, NOW);
  assert.deepEqual(timeline.window, { start: NOW - 10_000, end: NOW }, "never after now and at least 10 seconds");
});

test("panning to now leaves the window fixed and the playhead inside it", (t) => {
  const { timeline, wait } = open(t);
  timeline.pause();
  timeline.zoomWindow(1 / 60, NOW);
  timeline.panWindow(-10 * MINUTE);
  assert.deepEqual(timeline.window, { start: NOW - 11 * MINUTE, end: NOW - 10 * MINUTE });
  assert.equal(timeline.at, timeline.window.start);
  timeline.panWindow(HOUR);
  wait(HOUR);
  assert.deepEqual(timeline.window, { start: NOW - MINUTE, end: NOW });
  assert.equal(timeline.at, NOW - MINUTE);
});

test("the ruler has round times of the clock, the day at midnight, and no tick under a label", () => {
  const utc = { mode: "utc", zero: null };
  const day = { start: NOW - 24 * HOUR, end: NOW, width: 800 };
  const { labels, ticks } = rulerOf(day, utc);
  assert.deepEqual(labels.map(({ x, text }) => [x, text]), [[200, "18:00"], [400, "12-29"], [600, "06:00"]]);
  assert.ok(ticks.every((tick) => labels.every(({ x }) => Math.abs(tick - x) > 16)));
  const texts = (span, clock = utc) => rulerOf({ ...span, width: 800 }, clock).labels.map(({ text }) => text);
  assert.deepEqual(texts({ start: NOW - 10_000, end: NOW }).slice(0, 2), ["11:59:52", "11:59:54"]);
  assert.deepEqual(texts({ start: NOW - HOUR, end: NOW }, { mode: "mission", zero: NOW - 31 * MINUTE }), ["T-00:20", "T-00:10", "T+00:00", "T+00:10", "T+00:20"]);
  for (let span = 10_000; span <= 365 * 24 * HOUR; span *= 1.7) {
    const { labels } = rulerOf({ start: NOW - span, end: NOW, width: 1200 }, utc);
    assert.ok(labels.length >= 2 && labels.length <= 11, `${span}`);
    assert.ok(labels.every(({ x }, i) => i === 0 || x - labels[i - 1].x >= 105));
  }
});

test("without a timeline on the screen everything is live", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const timeline = new Timeline();
  const hide = timeline.show();
  timeline.pause();
  timeline.goTo(NOW - HOUR);
  hide();
  assert.deepEqual([timeline.isLive, timeline.at], [true, null]);
  timeline.show();
  assert.equal(timeline.at, null);
});

test("hiding the timeline during replay shows live readings and ignores chart drags until it reopens", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  t.mock.method(telemetry, "latest", () => 42);
  t.mock.method(telemetry, "isStale", () => false);
  const hide = page.show();
  page.pause();
  page.goTo(NOW - HOUR);
  page.play();
  assert.equal(page.isPlaying, true);
  hide();
  assert.deepEqual([page.isLive, page.isPlaying], [true, false]);
  assert.deepEqual([shown.latest("p"), shown.isStale("p")], [42, false]);

  page.goLive();
  page.goTo(NOW - 2 * HOUR);
  t.after(page.show());
  assert.deepEqual([page.at, page.isPlaying], [null, false]);
});

test("samples are loaded one request at a time, always for the newest time, and before a replay runs out", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const asked = [];
  let answer;
  const loader = new SpanLoader(
    ({ start, end }) => {
      asked.push([start, end]);
      return new Promise((resolve) => (answer = resolve));
    },
    () => {},
  );
  const need = (time) => loader.need({ start: time, end: time, step: 1 }, 100);
  const settle = async () => {
    answer();
    await new Promise(setImmediate);
  };
  for (const time of [1000, 2000, 3000]) need(time);
  assert.deepEqual(asked, [[900, 1100]]);
  await settle();
  assert.deepEqual(asked.slice(1), [[2900, 3100]]);
  await settle();
  need(3050);
  assert.equal(asked.length, 2);
  need(3051);
  assert.deepEqual(asked.slice(2), [[2951, 3151]]);
  loader.stop();
  await settle();
  assert.equal(loader.covers({ start: 3000, end: 3000 }), false);
});

test("short loops reuse recorded samples without fetching beyond the fixed end", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: NOW });
  t.after(page.show());
  page.pause();
  page.setEnd(NOW - HOUR);
  page.setRange(20_000);
  const { start, end } = page.window;
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    const query = new URL(url, "http://praxis").searchParams;
    requests.push(Date.parse(query.get("end")));
    if (query.get("limit") === "1") return Response.json([]);
    const times = [end, start + 5000, start + 5000, start];
    return Response.json(times.map((time, value) => ({ time: new Date(time).toISOString(), value })));
  });
  page.goTo(start);
  shown.latest("loop");
  await new Promise(setImmediate);
  page.play();
  for (let loop = 0; loop < 3; loop++) {
    assert.equal(shown.latest("loop"), 3);
    page.advance(5000);
    assert.equal(shown.latest("loop"), 1);
    page.advance(14_999);
    assert.equal(shown.latest("loop"), 1);
    page.advance(1);
  }
  assert.deepEqual(requests, [start - 30_000, end]);
});

test("a channel shows its last recorded value of the shown time, and the live one after that", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: NOW });
  channelTypes.set(new Map([["valve", "bool"]]));
  t.after(() => channelTypes.set(new Map()));
  t.mock.method(telemetry, "latest", () => true);
  const at = NOW - HOUR;
  const sample = (time, value) => ({ time: new Date(time).toISOString(), value });
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    const query = new URL(url, "http://praxis").searchParams;
    requests.push(query);
    return Response.json(query.get("limit") === "1" ? [sample(at - 2 * HOUR, 1)] : [sample(at + 1000, 1), sample(at - 6000, 0)]);
  });
  t.after(page.show());
  assert.equal(shown.latest("valve"), true);
  page.pause();
  t.after(() => page.goLive());
  page.goTo(at);
  assert.equal(shown.latest("valve"), undefined, "a live value is never shown as a value of the past");
  assert.equal(shown.isStale("valve"), true);
  await new Promise(setImmediate);
  assert.deepEqual([shown.latest("valve"), shown.isStale("valve", 5000), shown.isStale("valve", 7000)], [false, true, false]);
  page.goTo(at + 1000);
  assert.deepEqual([shown.latest("valve"), shown.isStale("valve")], [true, false]);
  page.goTo(at - 10_000);
  assert.deepEqual([shown.latest("valve"), shown.isStale("valve")], [true, true]);
  assert.equal(requests.length, 2);
  page.goLive();
  assert.equal(shown.latest("valve"), true);
});

test("a scrub shows the newest value that is loaded, but nothing when the API stops answering", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: NOW });
  let clock = 0;
  t.mock.method(performance, "now", () => clock);
  const answers = [];
  t.mock.method(globalThis, "fetch", (url) => {
    const end = Date.parse(new URL(url, "http://praxis").searchParams.get("end"));
    return new Promise((resolve) => answers.push(() => resolve(Response.json([{ time: new Date(end).toISOString(), value: end }]))));
  });
  const settle = async () => {
    for (const answer of answers.splice(0)) answer();
    await new Promise(setImmediate);
  };
  t.after(page.show());
  page.pause();
  t.after(() => page.goLive());
  const read = (time) => {
    page.goTo(time);
    return shown.latest("p");
  };
  const [first, second, third] = [NOW - 3 * HOUR, NOW - 2 * HOUR, NOW - HOUR];
  assert.equal(read(first), undefined);
  assert.equal(read(second), undefined);
  await settle();
  assert.equal(read(third), first - 30_000, "the last sample at or before the loaded time");
  await settle();
  clock = 499;
  assert.equal(read(third), second - 30_000);
  clock = 501;
  assert.equal(read(third), undefined);
});

test("a gap, a null sample and a failed request stay stale even after loading finishes", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: NOW });
  t.after(page.show());
  t.after(() => page.goLive());
  t.mock.method(telemetry, "time", () => NOW);
  t.mock.method(telemetry, "latest", () => 10);
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url.includes("/failed/")) return new Response(null, { status: 503 });
    const time = new Date(NOW - 300).toISOString();
    return Response.json(url.includes("/null/") ? [{ time, value: null }] : []);
  });
  page.pause();
  for (const key of ["empty", "null", "failed"]) {
    assert.equal(shown.latest(key), 10, "a pause holds the last live value during the request");
    assert.equal(shown.isStale(key), true);
  }
  await new Promise(setImmediate);
  for (const key of ["empty", "null", "failed"]) {
    assert.equal(shown.isStale(key), true);
    assert.notEqual(shown.latest(key), 10);
  }
});

test("a scrub is stale only where the recording has a gap, never because it is loading", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: NOW });
  let clock = 0;
  t.mock.method(performance, "now", () => clock);
  t.mock.method(telemetry, "isStale", () => false);
  t.after(page.show());
  page.pause();
  t.after(() => page.goLive());
  const gap = NOW - 3 * HOUR;
  t.mock.method(globalThis, "fetch", async (url) => {
    const query = new URL(url, "http://praxis").searchParams;
    const [start, end] = ["start", "end"].map((name) => Date.parse(query.get(name)));
    if (!query.has("start") || (gap >= start && gap <= end)) return Response.json([]);
    const times = Array.from({ length: Math.floor((end - start) / 1000) + 1 }, (_, i) => end - i * 1000);
    return Response.json(times.map((time) => ({ time: new Date(time).toISOString(), value: 1 })));
  });
  const goTo = (time) => {
    page.goTo(time);
    return shown.isStale("p");
  };
  const settle = () => new Promise(setImmediate);

  assert.equal(goTo(NOW - HOUR), false, "the first request is on its way");
  await settle();
  for (const time of [NOW - 2 * HOUR, NOW - HOUR, NOW - 5 * HOUR]) {
    assert.equal(goTo(time), false, "loading");
    clock += 1000;
    assert.equal(shown.isStale("p"), false, "a slow request");
    await settle();
    assert.deepEqual([shown.latest("p"), shown.isStale("p")], [1, false]);
  }
  goTo(gap);
  await settle();
  assert.equal(shown.isStale("p"), true, "a gap");
  assert.equal(goTo(NOW - HOUR), true, "the last known state stays while loading");
  await settle();
  assert.equal(shown.isStale("p"), false, "the warning ends in the same drag");
});

test("samples that a fast replay loads further apart are not a gap", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: NOW });
  t.after(page.show());
  page.pause();
  t.after(() => {
    page.setSpeed(1);
    page.goLive();
  });
  const at = NOW - HOUR;
  t.mock.method(globalThis, "fetch", async () => Response.json([{ time: new Date(at - 1400).toISOString(), value: 1 }]));
  page.setSpeed(10);
  page.goTo(at);
  shown.latest("p");
  await new Promise(setImmediate);
  assert.equal(shown.isStale("p", 1000), false);
  page.goTo(at + 2000);
  assert.equal(shown.isStale("p", 1000), true);
});

test("the clock shows the date and minutes, and gains precision on zoom", (t) => {
  open(t);
  assert.equal(momentLabel(NOW, 1000), "2026-12-29 12:00");
  const old = Date.UTC(2020, 0, 2, 3, 4, 5, 678);
  assert.deepEqual(
    [1000, 500, 100, 1].map((scale) => momentLabel(old, scale)),
    ["2020-01-02 03:04", "2020-01-02 03:04:05", "2020-01-02 03:04:05.6", "2020-01-02 03:04:05.678"],
  );
});

test("the local date and offset follow the sample across midnight and a clock change", (t) => {
  const midnight = Date.UTC(2027, 0, 1);
  t.mock.method(Date.prototype, "getTimezoneOffset", function () {
    return this.getTime() < midnight ? -345 : 240;
  });
  const clock = { mode: "local", zero: null };
  assert.equal(momentLabel(midnight - MINUTE, 1000, clock), "2027-01-01 05:44 UTC+05:45");
  assert.equal(momentLabel(midnight, 1000, clock), "2026-12-31 20:00 UTC-04:00");
  assert.equal(clockTime(midnight, clock, 8), "20:00:00");
});

test("a mission clock keeps its zero when switching clocks and never moves the replay", (t) => {
  const { timeline } = open(t);
  timeline.setClock("mission");
  assert.equal(timeline.clock.mode, "utc", "a mission needs a start time");
  const zero = NOW - 2 * HOUR + 123;
  timeline.pause();
  timeline.setRange(3 * HOUR);
  timeline.goTo(zero);
  timeline.play();
  timeline.setClock("mission", timeline.at);
  assert.equal(momentLabel(timeline.at, 1, timeline.clock), "T+00:00:00.000");
  assert.equal(momentLabel(zero - 1234, 1, timeline.clock), "T-00:00:01.234");
  assert.equal(momentLabel(zero + 123 * HOUR + MINUTE, 1000, timeline.clock), "T+123:01:00");
  timeline.setClock("local");
  timeline.setClock("mission");
  assert.equal(clockTime(zero + 1500, timeline.clock, 12), "T+00:00:01.500");
  assert.deepEqual([timeline.at, timeline.isPlaying], [zero, true]);
  timeline.goLive();
  assert.equal(timeline.clock.zero, zero);
  assert.equal(clockParts(null, 1000, timeline.clock).value, "--:--:--");
});

test("the persistent offset shows minutes without seconds and rounds across hours", () => {
  assert.deepEqual([0, MINUTE - 1, MINUTE, 12 * MINUTE + 43_000, HOUR - 1000, HOUR + 7 * MINUTE, 49 * HOUR].map(behindLabel), [
    "<1 min behind",
    "<1 min behind",
    "1 min behind",
    "13 min behind",
    "1 h behind",
    "1 h 7 min behind",
    "2 d 1 h behind",
  ]);
});

test("the preview shows the distance behind live at different zoom levels", () => {
  const behind = (ms) => previewLabel(ms, null);
  assert.deepEqual([250, 12_400, 70_000, 2 * HOUR + MINUTE, 49 * HOUR].map(behind), [
    "250 ms behind",
    "12.4 s behind",
    "1 min 10 s behind",
    "2 h 1 min behind",
    "2 d 1 h behind",
  ]);
});

test("the preview shows the length of a marked range wherever the pointer is", () => {
  const range = { start: NOW - 30 * MINUTE, end: NOW - 15 * MINUTE };
  assert.equal(previewLabel(20 * MINUTE, range), "15 min range");
  assert.equal(previewLabel(HOUR, range), "15 min range");
});

test("zooming and panning the window notify subscribers", (t) => {
  const { timeline } = open(t);
  timeline.pause();
  let notifications = 0;
  const stop = timeline.subscribe(() => notifications++);
  timeline.zoomWindow(0.5, NOW - 10_000);
  timeline.panWindow(-5_000);
  stop();
  assert.equal(notifications, 2);
});

test("a typed time reads like the clock shows it", () => {
  const near = Date.UTC(2026, 11, 29, 3, 4, 5);
  const utc = { mode: "utc", zero: null };
  const read = (text, clock = utc) => parseMoment(text, clock, near);
  const at = Date.UTC(2026, 11, 28, 16, 31, 5);
  assert.deepEqual(["12/28/26 16:31:05", " 12/28/2026  16:31:05 ", "2026-12-28T16:31:05Z", "2026-12-28 16:31:05"].map((text) => read(text)), [at, at, at, at]);
  assert.equal(read("16:31"), Date.UTC(2026, 11, 29, 16, 31), "without a date it is the same day");
  assert.equal(read("9:05:01.25"), Date.UTC(2026, 11, 29, 9, 5, 1, 250));
  assert.deepEqual(["", "soon", "25:00", "12:60", "13/01/26 10:00", "02/31/26 10:00", "12/28/26"].map((text) => read(text)), Array(7).fill(null));

  const local = { mode: "local", zero: null };
  assert.equal(parseMoment(momentLabel(at, 1, local).slice(0, 23), local, near), at);
  assert.equal(read("2026-12-28T16:31:05Z", local), at, "a pasted UTC time stays UTC");

  const mission = { mode: "mission", zero: at };
  assert.deepEqual(["T+00:05:00", "0:05", "-123:00:01.5"].map((text) => read(text, mission)), [at + 5 * MINUTE, at + 5 * MINUTE, at - 123 * HOUR - 1500]);
  assert.equal(read("12/28/26 16:31:05", mission), at, "a date is still a date");
  for (const text of ["T-01:99:00", "T-01:00:61", "T-99999999999:00:00"]) assert.equal(read(text, mission), null);
});

test("entering a whole second bound does not leave hidden milliseconds in the duration", (t) => {
  const { timeline, wait } = open(t);
  wait(875);
  timeline.pause();
  timeline.setStart(NOW - 20_000);
  assert.deepEqual(timeline.window, { start: NOW - 20_000, end: NOW });
  timeline.goLive();
  timeline.pause();
  timeline.setEnd(NOW - HOUR + 20_000);
  assert.deepEqual(timeline.window, { start: NOW - HOUR, end: NOW - HOUR + 20_000 });
});

test("editing a fixed bound keeps the playhead inside, even when the bounds cross", (t) => {
  const { timeline, wait } = open(t);
  timeline.pause();
  timeline.setStart(NOW - 30 * MINUTE);
  timeline.setEnd(NOW - 10 * MINUTE);
  assert.deepEqual(timeline.window, { start: NOW - 30 * MINUTE, end: NOW - 10 * MINUTE });
  assert.equal(timeline.at, timeline.window.start);
  timeline.setEnd(NOW - HOUR);
  assert.deepEqual(timeline.window, { start: NOW - 80 * MINUTE, end: NOW - HOUR });
  timeline.setStart(NOW - 40 * MINUTE);
  assert.deepEqual(timeline.window, { start: NOW - 40 * MINUTE, end: NOW - 20 * MINUTE });
  timeline.setEnd(NOW);
  wait(HOUR);
  assert.equal(timeline.window.end, NOW);
  assert.equal(timeline.isLive, false);
});

test("long mission labels keep a gap on a narrow ruler", () => {
  const clock = { mode: "mission", zero: NOW - 20_000 * HOUR };
  const { labels } = rulerOf({ start: NOW - 10_000, end: NOW, width: 560 }, clock);
  assert.ok(labels.length >= 2);
  for (let i = 1; i < labels.length; i++) {
    assert.ok(labels[i].x - labels[i - 1].x >= 7.8 * labels[i].text.length + 14);
  }
});
