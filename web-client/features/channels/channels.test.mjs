import assert from "node:assert/strict";
import { test } from "node:test";
import { outcomeToasts } from "./commands.ts";
import { channelDrag } from "./drag.ts";
import { createSimulator } from "./simulator.ts";
import { formatTelemetry } from "./telemetry.ts";

test("values are formatted, and missing ones are shown as --", () => {
  assert.equal(formatTelemetry(12.345, 2), "12.35");
  assert.equal(formatTelemetry(-0.01), "0.0");
  assert.equal(formatTelemetry(-0.06), "-0.1");
  assert.equal(formatTelemetry(true), "TRUE");
  assert.equal(formatTelemetry("ARMED"), "ARMED");
  for (const missing of [undefined, null, NaN, Infinity]) assert.equal(formatTelemetry(missing), "--");
});

test("listeners only hear about their own channel, until they unsubscribe", (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"] });
  const source = createSimulator();
  const calls = { a: 0, b: 0 };
  const stopA = source.subscribe("a", () => calls.a++);
  const stopB = source.subscribe("b", () => calls.b++);
  assert.notEqual(source.latest("a"), source.latest("b"));
  t.mock.timers.tick(16);
  stopA();
  t.mock.timers.tick(16);
  stopB();
  t.mock.timers.tick(160);
  assert.deepEqual(calls, { a: 2, b: 3 });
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
  const texts = (result) => {
    const { success, problem } = outcomeToasts("abort", true, { error: "", ...result });
    return [success?.text, problem?.text];
  };
  assert.deepEqual(texts({ outcome: "succeeded", devices: 2, confirmed: 2 }), ["abort TRUE: confirmed by 2 devices.", undefined]);
  assert.deepEqual(texts({ outcome: "failed", devices: 3, confirmed: 2, error: "Pad is not connected." }), [
    "abort TRUE: confirmed by 2 of 3 devices.",
    "abort TRUE: failed on 1 device. Pad is not connected.",
  ]);
  assert.deepEqual(texts({ outcome: "unknown", devices: 1, confirmed: 0 }), [
    undefined,
    "abort TRUE: no answer from 1 device, it may or may not have been executed.",
  ]);
  assert.deepEqual(texts({ outcome: "rejected", devices: 0, confirmed: 0, error: "Nothing was sent." }), [undefined, "abort TRUE: not sent. Nothing was sent."]);
});
