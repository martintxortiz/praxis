import assert from "node:assert/strict";
import test from "node:test";
import {
  CHANNEL_DRAG_MIME,
  extractDraggedChannels,
  hasDraggedChannels,
  readDraggedChannels,
  writeDraggedChannels,
} from "./channel-dnd.ts";

function createMockDataTransfer() {
  const store = new Map();
  return {
    get types() {
      return [...store.keys()];
    },
    setData(type, data) {
      store.set(type, data);
    },
    getData(type) {
      return store.get(type) ?? "";
    },
  };
}

test("writeDraggedChannels, hasDraggedChannels, and readDraggedChannels round-trip valid channels", () => {
  const dt = createMockDataTransfer();
  assert.equal(writeDraggedChannels(dt, []), false);
  assert.equal(hasDraggedChannels(dt), false);

  const channels = [
    { id: "ch-1", key: "lox_tank_pressure", name: "LOX Tank Pressure" },
    { id: "ch-2", key: "turbine_temp", name: "turbine_temp" },
  ];
  assert.equal(writeDraggedChannels(dt, channels), true);
  assert.equal(hasDraggedChannels(dt), true);
  assert.deepEqual(readDraggedChannels(dt), channels);
});

test("readDraggedChannels filters malformed payloads and extractDraggedChannels skips roots/groups", () => {
  const dt = createMockDataTransfer();
  dt.setData(CHANNEL_DRAG_MIME, "{invalid json");
  assert.deepEqual(readDraggedChannels(dt), []);

  dt.setData(
    CHANNEL_DRAG_MIME,
    JSON.stringify([
      { id: "ch-1", key: "valid_key", name: "Valid" },
      { id: "", key: "missing_id", name: "Bad" },
      { id: "ch-3", name: "Missing key" },
      null,
    ]),
  );
  assert.deepEqual(readDraggedChannels(dt), [{ id: "ch-1", key: "valid_key", name: "Valid" }]);

  const rows = [
    { id: "r", parent_id: null, name: "Channels", type: "ROOT" },
    { id: "g", parent_id: "r", name: "Data", type: "GROUP" },
    { id: "c1", parent_id: "g", name: "IMU", key: "imu_a", type: "DATA" },
    { id: "c2", parent_id: "g", name: "Raw", type: "DATA" },
  ];
  assert.deepEqual(extractDraggedChannels(rows, ["r", "g", "c1", "c2"]), [
    { id: "c1", key: "imu_a", name: "IMU" },
    { id: "c2", key: "c2", name: "Raw" },
  ]);
});
