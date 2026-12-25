import assert from "node:assert/strict";
import { test } from "node:test";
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
