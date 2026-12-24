import assert from "node:assert/strict";
import test from "node:test";
import {
  createTelemetrySimulator,
  deriveSineWaveConfig,
  evaluateSineWave,
  formatTelemetryValue,
} from "./telemetry.ts";

test("formatTelemetryValue formats numbers, booleans, strings, and empty values", () => {
  assert.equal(formatTelemetryValue(15.24), "15.2");
  assert.equal(formatTelemetryValue(15.24, { precision: 2 }), "15.24");
  assert.equal(formatTelemetryValue(-0.01, { precision: 1 }), "0.0");
  assert.equal(formatTelemetryValue(null), "--");
  assert.equal(formatTelemetryValue(undefined, { fallback: "N/A" }), "N/A");
  assert.equal(formatTelemetryValue(Number.NaN), "--");
  assert.equal(formatTelemetryValue(true), "TRUE");
  assert.equal(formatTelemetryValue(false), "FALSE");
  assert.equal(formatTelemetryValue("NOMINAL"), "NOMINAL");
});

test("deriveSineWaveConfig is deterministic and distinct across channels", () => {
  const a1 = deriveSineWaveConfig("lox_tank_pressure");
  const a2 = deriveSineWaveConfig("lox_tank_pressure");
  const b = deriveSineWaveConfig("chamber_temp");
  assert.deepEqual(a1, a2);
  assert.notDeepEqual(a1, b);
});

test("createTelemetrySimulator isolates per-channel notifications, emits initial values, and stops cleanly", async () => {
  let clockMs = 0;
  const turbineConfig = { offset: 15, amplitude: 5, frequencyHz: 0.25, phase: 0 };
  const sim = createTelemetrySimulator({
    intervalMs: 20,
    now: () => clockMs,
    channels: { turbine: turbineConfig },
  });

  let turbineHits = 0;
  let otherHits = 0;

  const unsubTurbine = sim.subscribe("turbine", () => {
    turbineHits += 1;
  });
  // Immediate initial sample at t = 0 -> sin(0) = 0 -> value = 15
  assert.equal(turbineHits, 1);
  assert.equal(sim.getLatest("turbine"), 15);

  const unsubOther = sim.subscribe("lox_pressure", () => {
    otherHits += 1;
  });
  assert.equal(otherHits, 1);
  assert.equal(turbineHits, 1);

  // Advance clock by 1s (quarter cycle at 0.25 Hz -> sin(pi/2) = 1 -> value = 20)
  clockMs = 1000;
  await new Promise((resolve) => setTimeout(resolve, 35));
  assert.ok(turbineHits >= 2);
  assert.ok(otherHits >= 2);
  assert.ok(
    Math.abs(Number(sim.getLatest("turbine")) - evaluateSineWave(turbineConfig, 1)) < 1e-9,
  );

  unsubTurbine();
  unsubOther();
  await new Promise((resolve) => setTimeout(resolve, 10));
  const afterStopHits = turbineHits;
  await new Promise((resolve) => setTimeout(resolve, 35));
  assert.equal(turbineHits, afterStopHits);
  sim.stop();
});
