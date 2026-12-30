import assert from "node:assert/strict";
import { test } from "node:test";
import { describeOutcome, formatCommandValue, outcomeToasts, parseCommandValue, sendCommand } from "./commands.ts";
import { channelDrag } from "./drag.ts";
import { shown } from "./shown.ts";
import { formatTelemetry } from "./telemetry.ts";
import { timeline } from "../timeline/timeline.ts";

test("values are formatted, and missing ones are shown as --", () => {
  assert.equal(formatTelemetry(12.345, 2), "12.35");
  assert.equal(formatTelemetry(-0.01), "0.0");
  assert.equal(formatTelemetry(-0.06), "-0.1");
  assert.equal(formatTelemetry(true), "TRUE");
  assert.equal(formatTelemetry("ARMED"), "ARMED");
  for (const missing of [undefined, null, NaN, Infinity]) assert.equal(formatTelemetry(missing), "--");
});

test("dropped channels are checked before they are used", () => {
  const transfer = {
    data: {},
    get types() {
      return Object.keys(this.data);
    },
    setData(type, value) {
      this.data[type] = value;
    },
    getData(type) {
      return this.data[type] ?? "";
    },
  };
  assert.equal(channelDrag.read(transfer), null);
  channelDrag.write(transfer, [{ key: "p_lox", name: "LOX" }, { key: "", name: "No key" }, "text"]);
  assert.ok(channelDrag.isIn(transfer));
  assert.deepEqual(channelDrag.read(transfer), [{ key: "p_lox", name: "LOX" }]);
});

test("the result of a command says apart how many devices confirmed and which did not", () => {
  const read = (result) => {
    const { success, problem } = outcomeToasts("abort", true, { problems: [], error: "", ...result });
    return [success?.text, problem?.text, problem?.details];
  };
  assert.deepEqual(read({ outcome: "succeeded", devices: 2, confirmed: 2 }), ["Confirmed by 2 devices.", undefined, undefined]);
  assert.deepEqual(read({ outcome: "failed", devices: 3, confirmed: 2, problems: [{ device: "Pad", text: "not connected" }] }), [
    "Confirmed by 2 of 3 devices.",
    "Failed on 1 of 3 devices. Pad: not connected.",
    undefined,
  ]);
  assert.deepEqual(read({ outcome: "unknown", devices: 1, confirmed: 0 }), [
    undefined,
    "No answer from 1 device. It may have been executed.",
    undefined,
  ]);
  assert.deepEqual(read({ outcome: "rejected", devices: 0, confirmed: 0, error: "Invalid request." }), [
    undefined,
    "Not sent. Invalid request.",
    undefined,
  ]);
});

test("devices with the same problem are listed together", () => {
  const problems = [
    { device: "Pad", text: "not connected" },
    { device: "Pump A", text: "the valve is stuck" },
    { device: "Tank", text: "not connected" },
    { device: "Pump B", text: "p_lox did not rise" },
  ];
  const { text, details } = describeOutcome("abort", true, { outcome: "failed", devices: 4, confirmed: 0, problems, error: "" });
  assert.equal(text, "Failed on 4 devices.");
  assert.deepEqual(details, [
    { names: ["Pad", "Tank"], text: "Not connected." },
    { names: ["Pump A"], text: "The valve is stuck." },
    { names: ["Pump B"], text: "p_lox did not rise." },
  ]);
});

test("only values of the right type can be sent", () => {
  const values = (type, ...texts) => texts.map((text) => parseCommandValue(type, text));
  assert.deepEqual(values("bool", "true", "false", "", "1"), [true, false, undefined, undefined]);
  assert.deepEqual(values("int", "-5", " 7 ", "1.5", "", "9007199254740993", "0x10"), [-5, 7, undefined, undefined, undefined, undefined]);
  assert.deepEqual(values("float", "1.25", ".5", "1e3", "1,5", "1e999", "", "Infinity"), [
    1.25,
    0.5,
    1000,
    undefined,
    undefined,
    undefined,
    undefined,
  ]);
  assert.deepEqual(values("str", "ARM", ""), ["ARM", undefined]);
  assert.deepEqual([12.345, true, "ARM"].map(formatCommandValue), ["12.345", "TRUE", "ARM"]);
});

test("only an answer of the API can promise that a command was not sent", async (t) => {
  const send = async (answer) => {
    t.mock.method(globalThis, "fetch", async (url) => {
      assert.equal(url, "/api/v1/commands/lamp_cmd");
      return answer();
    });
    return sendCommand("lamp_cmd", true);
  };
  const json = (status, body) => () => Response.json(body, { status });
  const problems = [{ device: "Pump", text: "stuck" }];
  assert.deepEqual(await send(json(200, { outcome: "failed", devices: 2, confirmed: 1, problems: [...problems, "?"] })), {
    outcome: "failed",
    devices: 2,
    confirmed: 1,
    problems,
    error: "",
  });
  const refused = await send(json(409, { detail: "Pump: not connected. Nothing was sent." }));
  assert.deepEqual([refused.outcome, refused.error], ["rejected", "Pump: not connected."]);
  const unclear = [
    json(500, { detail: "Broken" }),
    json(200, "?"),
    json(404, {}),
    () => new Response("Internal Server Error", { status: 500 }),
    () => Promise.reject(new TypeError("Failed to fetch")),
  ];
  for (const answer of unclear) assert.equal((await send(answer)).outcome, "unknown");
});

test("workspace replay blocks widget commands and leaves the live channel dialog available", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({}));
  const hide = timeline.show();
  timeline.pause();
  t.after(() => (timeline.goLive(), hide()));
  const result = await sendCommand("lamp_cmd", true, { devices: ["lamp"], workspaceId: "test" });
  assert.deepEqual([result.outcome, result.error, fetch.mock.callCount()], ["rejected", "Go live to send commands.", 0]);
  await sendCommand("lamp_cmd", true, { devices: ["lamp"] });
  assert.equal(fetch.mock.callCount(), 1);
});

test("shown notifies a shared listener once on timeline changes and isolates recorded channel updates", async (t) => {
  const hide = timeline.show();
  let sharedCalls = 0;
  let otherCalls = 0;
  const shared = () => sharedCalls++;
  const other = () => otherCalls++;
  const stopA = shown.subscribe("ch_a", shared);
  const stopB = shown.subscribe("ch_b", shared);
  const stopDuplicate = shown.subscribe("ch_a", shared, 30_000);
  stopDuplicate();
  const stopOther = shown.subscribe("ch_other", other);
  t.after(() => {
    stopA();
    stopB();
    stopOther();
    timeline.goLive();
    hide();
  });

  t.mock.method(globalThis, "fetch", async () => Response.json({ samples: [[1000, 42]] }));
  sharedCalls = 0;
  otherCalls = 0;
  timeline.pause();
  assert.deepEqual([sharedCalls, otherCalls], [1, 1]);

  sharedCalls = 0;
  otherCalls = 0;
  shown.latest("ch_a");
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(sharedCalls, 1);
  assert.equal(otherCalls, 0);
});
