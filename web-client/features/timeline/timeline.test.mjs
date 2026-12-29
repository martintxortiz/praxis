import assert from "node:assert/strict";
import { test } from "node:test";
import { SpanLoader } from "../channels/span-loader.ts";
import { shown } from "../channels/shown.ts";
import { telemetry } from "../channels/telemetry.ts";
import { channelTypes } from "../channels/units.ts";
import { behindLabel, clockParts, clockTime, momentLabel, parseMoment, previewLabel } from "./labels.ts";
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

test("a pause stays at its time, and a replay runs from there until it is live again", (t) => {
  const { timeline, wait } = open(t);
  assert.deepEqual([timeline.isLive, timeline.at], [true, null]);
  timeline.pause();
  wait(5000);
  timeline.advance(5000);
  assert.equal(timeline.at, NOW, "paused");
  timeline.setSpeed(2);
  timeline.play();
  timeline.advance(1000);
  assert.equal(timeline.at, NOW + 2000);
  timeline.advance(2000);
  assert.deepEqual([timeline.isLive, timeline.isPlaying], [true, false]);
  timeline.goTo(NOW + 60 * MINUTE);
  assert.equal(timeline.isLive, true, "there is nothing after now");
});

test("the range is how much time the timeline covers, and the shown time stays in view", (t) => {
  const { timeline } = open(t);
  timeline.setRange(24 * HOUR);
  assert.deepEqual(timeline.window, { start: NOW - 24 * HOUR, end: NOW });
  assert.equal(timeline.isLive, true, "the range changes no value on the page");
  timeline.goTo(NOW - 20 * HOUR);
  timeline.setRange(HOUR);
  assert.deepEqual([timeline.at, timeline.window], [NOW - 20 * HOUR, { start: NOW - 20.5 * HOUR, end: NOW - 19.5 * HOUR }]);
  timeline.goTo(NOW - 10 * MINUTE);
  timeline.setRange(6 * HOUR);
  assert.equal(timeline.window.end, NOW);
});

test("zooming to a part covers that part, and moves only a time that is outside", (t) => {
  const { timeline } = open(t);
  timeline.zoomTo(NOW - 20 * MINUTE, NOW - 40 * MINUTE);
  const part = { start: NOW - 40 * MINUTE, end: NOW - 20 * MINUTE };
  assert.deepEqual([timeline.window, timeline.at], [part, part.start]);
  timeline.goTo(NOW - 25 * MINUTE);
  timeline.zoomTo(NOW - 30 * MINUTE, NOW - 22 * MINUTE);
  assert.equal(timeline.at, NOW - 25 * MINUTE);
  timeline.zoomTo(NOW - 1000, NOW + HOUR);
  assert.deepEqual(timeline.window, { start: NOW - 10_000, end: NOW }, "never after now and at least 10 seconds");
});

test("the window follows now, keeps a paused time in view, and lets the user look elsewhere", (t) => {
  const { timeline, wait } = open(t);
  timeline.zoomWindow(1 / 60, NOW - 30_000);
  assert.deepEqual(timeline.window, { start: NOW - MINUTE, end: NOW }, "now stays at the right edge");
  timeline.pause();
  timeline.advance(16);
  wait(2 * MINUTE);
  timeline.advance(16);
  assert.deepEqual(timeline.window, { start: NOW, end: NOW + MINUTE });
  timeline.panWindow(-10 * MINUTE);
  timeline.advance(16);
  assert.equal(timeline.window.end, NOW - 9 * MINUTE);
  timeline.panWindow(HOUR);
  timeline.advance(16);
  assert.equal(timeline.window.end, NOW + 2 * MINUTE);
  timeline.goTo(NOW - 5 * HOUR);
  assert.equal(timeline.window.start, NOW - 5 * HOUR, "a chosen time is always in view");
  timeline.goLive();
  assert.equal(timeline.window.end, NOW + 2 * MINUTE);
});

test("a live page stays live when the timeline zooms to a part that ends at now", (t) => {
  const { timeline } = open(t);
  timeline.zoomTo(NOW - 3 * HOUR, Infinity);
  assert.deepEqual([timeline.isLive, timeline.window], [true, { start: NOW - 3 * HOUR, end: NOW }]);
  timeline.zoomTo(NOW - 3 * HOUR, NOW - HOUR);
  assert.equal(timeline.at, NOW - 3 * HOUR);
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
  timeline.goTo(NOW - HOUR);
  hide();
  assert.deepEqual([timeline.isLive, timeline.at], [true, null]);
  timeline.show();
  assert.equal(timeline.at, NOW - HOUR);
});

test("hiding the timeline during replay shows live readings and ignores chart drags until it reopens", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  t.mock.method(telemetry, "latest", () => 42);
  t.mock.method(telemetry, "isStale", () => false);
  const hide = page.show();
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
  t.after(() => page.goLive());
  assert.equal(shown.latest("valve"), true);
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

test("moving one end of the window never moves the time shown, and pushes the other end when it is in the way", (t) => {
  const { timeline } = open(t);
  const minutesAgo = () => [timeline.window.start, timeline.window.end].map((time) => (NOW - time) / MINUTE);
  timeline.setStart(NOW - 30 * MINUTE);
  assert.deepEqual([minutesAgo(), timeline.followsNow], [[30, 0], true]);
  timeline.setEnd(NOW - 10 * MINUTE);
  assert.deepEqual([minutesAgo(), timeline.followsNow], [[30, 10], false]);
  timeline.setStart(NOW - 5 * MINUTE);
  assert.deepEqual(minutesAgo(), [5, 0], "never after now");
  timeline.setEnd(NOW - 60 * MINUTE);
  assert.deepEqual(minutesAgo(), [65, 60], "keeps its length");
  timeline.setStart(NOW - 366 * 24 * HOUR);
  assert.equal(timeline.window.end - timeline.window.start, 5 * MINUTE);
  timeline.setEnd(Infinity);
  assert.deepEqual([minutesAgo()[1], timeline.followsNow, timeline.isLive], [0, true, true]);
});

test("a range ending at now follows the clock even if time advances during the edit", (t) => {
  const { timeline } = open(t);
  let now = NOW;
  t.mock.method(timeline, "now", () => now++);
  timeline.zoomTo(NOW - HOUR, Infinity);
  assert.equal(timeline.followsNow, true);
  timeline.zoomTo(NOW - HOUR, NOW - 1);
  assert.equal(timeline.followsNow, false);
  timeline.setRange(6 * HOUR);
  assert.equal(timeline.followsNow, true);
});

test("long mission labels keep a gap on a narrow ruler", () => {
  const clock = { mode: "mission", zero: NOW - 20_000 * HOUR };
  const { labels } = rulerOf({ start: NOW - 10_000, end: NOW, width: 560 }, clock);
  assert.ok(labels.length >= 2);
  for (let i = 1; i < labels.length; i++) {
    assert.ok(labels[i].x - labels[i - 1].x >= 7.8 * labels[i].text.length + 14);
  }
});
