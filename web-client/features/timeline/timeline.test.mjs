import assert from "node:assert/strict";
import { test } from "node:test";
import { SpanLoader } from "../channels/span-loader.ts";
import { shown } from "../channels/shown.ts";
import { telemetry } from "../channels/telemetry.ts";
import { channelTypes } from "../channels/units.ts";
import { readClock, UTC } from "./clock.ts";
import { clockParts, clockTime, durationLabel, momentLabel, monthStart, parseMoment, shiftMonth } from "./labels.ts";
import { rulerOf } from "./ruler.ts";
import { timeline as page, Timeline } from "./timeline.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const NOW = Date.UTC(2026, 11, 29, 12);

function open(t) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: NOW + 200 });
  const timeline = new Timeline();
  timeline.show();
  timeline.setLength(HOUR);
  return { timeline, wait: (ms) => t.mock.timers.setTime(Date.now() + ms) };
}

test("calendar navigation preserves the day when possible and stops at the last day of shorter months", () => {
  const end = Date.UTC(2024, 0, 31);
  assert.equal(monthStart(end, -1), Date.UTC(2023, 11, 1));
  assert.equal(shiftMonth(end, 1), Date.UTC(2024, 1, 29));
  assert.equal(shiftMonth(Date.UTC(2024, 1, 29), 12), Date.UTC(2025, 1, 28));
  assert.equal(shiftMonth(end, -1), Date.UTC(2023, 11, 31));
});

test("choosing a time stops a live timeline there, and never later than now", (t) => {
  const { timeline, wait } = open(t);
  timeline.goTo(NOW - MINUTE);
  assert.deepEqual([timeline.isLive, timeline.isPlaying, timeline.at], [false, false, NOW - MINUTE]);
  assert.deepEqual(timeline.window, { start: NOW - HOUR, end: NOW }, "the timeline itself does not move");
  wait(5000);
  assert.deepEqual([timeline.at, timeline.window.end], [NOW - MINUTE, NOW]);
  timeline.goTo(NOW + HOUR);
  assert.equal(timeline.at, NOW + 5000);
  timeline.goLive();
  assert.deepEqual([timeline.isLive, timeline.at], [true, null]);
});

test("the timeline follows a time outside it, with as much before it as after it", (t) => {
  const { timeline } = open(t);
  timeline.goTo(NOW - 5 * HOUR);
  assert.deepEqual(timeline.window, { start: NOW - 5.5 * HOUR, end: NOW - 4.5 * HOUR });
  timeline.goTo(NOW - MINUTE);
  assert.deepEqual(timeline.window, { start: NOW - HOUR, end: NOW });
});

test("play goes on from the paused moment, and is live again once it catches up with now", (t) => {
  const { timeline, wait } = open(t);
  timeline.play();
  assert.equal(timeline.isLive, true);
  timeline.pause();
  wait(10_000);
  timeline.advance(1000);
  assert.equal(timeline.at, NOW, "a pause does not move");
  timeline.play();
  assert.equal(timeline.at, NOW);
  timeline.advance(1000);
  assert.deepEqual([timeline.at, timeline.isPlaying], [NOW + 1000, true]);
  timeline.setSpeed(5);
  timeline.advance(1000);
  assert.equal(timeline.at, NOW + 6000);
  timeline.advance(1000);
  assert.deepEqual([timeline.isLive, timeline.isPlaying], [true, false]);

  timeline.pause();
  timeline.setSpeed(0.1);
  timeline.play();
  wait(1000);
  timeline.advance(1000);
  assert.equal(timeline.at, NOW + 10_100, "slow motion can start right after a pause");
});

test("a zoom of the timeline keeps the shown moment and its place, live and paused", (t) => {
  const { timeline } = open(t);
  timeline.zoom(0.5);
  assert.deepEqual([timeline.isLive, timeline.window], [true, { start: NOW - HOUR / 2, end: NOW }]);
  timeline.setLength(HOUR);
  timeline.goTo(NOW - 15 * MINUTE);
  timeline.zoom(0.5);
  assert.deepEqual(timeline.window, { start: NOW - 37.5 * MINUTE, end: NOW - 7.5 * MINUTE });
  timeline.zoom(8);
  assert.deepEqual([timeline.at, timeline.window], [NOW - 15 * MINUTE, { start: NOW - 4 * HOUR, end: NOW }], "never after now");
  timeline.setLength(1);
  assert.equal(timeline.window.end - timeline.window.start, 10_000);
});

test("a sideways scroll never leaves live, and takes the shown moment along at the edge of a paused timeline", (t) => {
  const { timeline } = open(t);
  timeline.pan(-MINUTE);
  assert.equal(timeline.isLive, true);
  timeline.pause();
  timeline.pan(-10 * MINUTE);
  assert.deepEqual([timeline.window.end, timeline.at], [NOW - 10 * MINUTE, NOW - 10 * MINUTE]);
  timeline.pan(5 * MINUTE);
  assert.deepEqual([timeline.window.end, timeline.at], [NOW - 5 * MINUTE, NOW - 10 * MINUTE]);
  timeline.pan(HOUR);
  assert.deepEqual([timeline.window.end, timeline.at], [NOW, NOW - 10 * MINUTE]);
});

test("the charts can show between a tenth of a second and a day", (t) => {
  const { timeline } = open(t);
  const chosen = [5000.4, 1, 1e12, null].map((ms) => {
    timeline.setDuration(ms);
    return timeline.duration;
  });
  assert.deepEqual(chosen, [5000, 100, 24 * HOUR, null]);
});

test("the ruler has round times of the clock, the day at midnight, and no tick under a label", () => {
  const utc = { mode: "utc", zero: null };
  const day = { start: NOW - 24 * HOUR, end: NOW, width: 800 };
  const { labels, ticks } = rulerOf(day, utc);
  assert.deepEqual(labels.map(({ x, text }) => [x, text]), [[200, "18:00"], [400, "29 Dec"], [600, "06:00"]]);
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

test("no time can be chosen without a timeline on the screen, and the next workspace shows the same moment", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const timeline = new Timeline();
  timeline.pause();
  timeline.goTo(NOW - HOUR);
  assert.equal(timeline.isLive, true);
  const hide = timeline.show();
  timeline.goTo(NOW - HOUR);
  hide();
  assert.equal(timeline.at, NOW - HOUR);
  timeline.goTo(NOW - 2 * HOUR);
  assert.equal(timeline.at, NOW - HOUR);
  timeline.goLive();
  assert.equal(timeline.at, null);
});

test("going live during a replay shows live readings again", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  t.mock.method(telemetry, "latest", () => 42);
  t.mock.method(telemetry, "isStale", () => false);
  t.after(page.show());
  page.goTo(NOW - HOUR);
  page.play();
  assert.equal(page.isPlaying, true);
  assert.equal(shown.latest("p"), undefined);
  page.goLive();
  assert.deepEqual([page.isPlaying, shown.latest("p"), shown.isStale("p")], [false, 42, false]);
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
  assert.equal(shown.latest("valve"), true);
  page.pause();
  t.after(() => page.goLive());
  page.goTo(at);
  assert.equal(shown.latest("valve"), undefined, "a live value is never shown as a value of the past");
  assert.equal(shown.isStale("valve"), true);
  await new Promise(setImmediate);
  assert.deepEqual([shown.latest("valve"), shown.isStale("valve", 5000), shown.isStale("valve", 7000)], [false, true, false]);
  assert.equal(shown.time("valve"), page.at - 6000, "the reading keeps its own time");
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

test("a time gains precision on zoom, and has a date only on another day than now", (t) => {
  open(t);
  assert.deepEqual([momentLabel(NOW, 1000, UTC), momentLabel(NOW, 500, UTC)], ["12:00", "12:00:00"]);
  const old = Date.UTC(2020, 0, 2, 3, 4, 5, 678);
  assert.deepEqual(
    [1000, 500, 100, 1].map((scale) => momentLabel(old, scale, UTC)),
    ["2 Jan 2020 03:04", "2 Jan 2020 03:04:05", "2 Jan 2020 03:04:05.6", "2 Jan 2020 03:04:05.678"],
  );
});

test("the local date and offset follow the sample across midnight and a clock change", (t) => {
  const midnight = Date.UTC(2027, 0, 1);
  t.mock.method(Date.prototype, "getTimezoneOffset", function () {
    return this.getTime() < midnight ? -345 : 240;
  });
  const local = { mode: "local", zero: null };
  assert.deepEqual(clockParts(midnight - MINUTE, 1000, local), { date: "2027-01-01", value: "05:44", zone: "UTC+05:45" });
  assert.deepEqual(clockParts(midnight, 1000, local), { date: "2026-12-31", value: "20:00", zone: "UTC-04:00" });
  assert.equal(clockTime(midnight, local, 8), "20:00:00");
});

test("a mission clock counts from T0, needs one, and keeps it while another clock is shown", () => {
  const zero = NOW - 2 * HOUR + 123;
  assert.deepEqual([undefined, "local", {}, { mode: "mission" }].map(readClock), Array(4).fill(UTC));
  const mission = readClock({ mode: "mission", zero });
  assert.deepEqual(mission, { mode: "mission", zero });
  assert.deepEqual(readClock({ mode: "local", zero }), { mode: "local", zero });
  assert.equal(momentLabel(zero - 1234, 1, mission), "T-00:00:01.234");
  assert.equal(momentLabel(zero + 123 * HOUR + MINUTE, 1000, mission), "T+123:01:00");
  assert.equal(clockTime(zero + 1500, mission, 12), "T+00:00:01.500");
});

test("a duration has at most two units, and reads like the ones that are typed", () => {
  assert.deepEqual([0, 250, 1040, 12_400, MINUTE - 1, 70_000, HOUR - 400, 2 * HOUR + MINUTE + 5000, 49 * HOUR].map(durationLabel), [
    "0s",
    "0.25s",
    "1s",
    "12s",
    "1m",
    "1m 10s",
    "1h",
    "2h 1m",
    "2d 1h",
  ]);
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
  const { date, value } = clockParts(at, 1, local);
  assert.equal(parseMoment(`${date} ${value}`, local, near), at);
  assert.equal(read("2026-12-28T16:31:05Z", local), at, "a pasted UTC time stays UTC");

  const mission = { mode: "mission", zero: at };
  assert.deepEqual(["T+00:05:00", "0:05", "-123:00:01.5"].map((text) => read(text, mission)), [at + 5 * MINUTE, at + 5 * MINUTE, at - 123 * HOUR - 1500]);
  assert.equal(read("12/28/26 16:31:05", mission), at, "a date is still a date");
  for (const text of ["T-01:99:00", "T-01:00:61", "T-99999999999:00:00"]) assert.equal(read(text, mission), null);
});

test("long mission labels keep a gap on a narrow ruler", () => {
  const clock = { mode: "mission", zero: NOW - 20_000 * HOUR };
  const { labels } = rulerOf({ start: NOW - 10_000, end: NOW, width: 560 }, clock);
  assert.ok(labels.length >= 2);
  for (let i = 1; i < labels.length; i++) {
    assert.ok(labels[i].x - labels[i - 1].x >= 7.8 * labels[i].text.length + 14);
  }
});
