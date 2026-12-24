import assert from "node:assert/strict";
import test from "node:test";
import {
  TAB_ROUTES,
  findDeviceSpec,
  findLeafNode,
  isValidChannelKey,
  itemHref,
  matchRouteId,
  parseDashboardRoute,
  sanitizeChannelKey,
} from "./nodes.ts";

test("itemHref encodes dynamic segment IDs", () => {
  assert.equal(
    itemHref(TAB_ROUTES.explorer, "ws-123"),
    "/dashboard/workspace/ws-123",
  );
  assert.equal(
    itemHref(TAB_ROUTES.explorer, "a/b c"),
    "/dashboard/workspace/a%2Fb%20c",
  );
});

test("matchRouteId extracts first segment and handles edge cases", () => {
  assert.equal(
    matchRouteId("/dashboard/workspace/ws-123", TAB_ROUTES.explorer),
    "ws-123",
  );
  assert.equal(
    matchRouteId("/dashboard/workspace/ws-123/edit", TAB_ROUTES.explorer),
    "ws-123",
  );
  assert.equal(
    matchRouteId("/dashboard/workspace/a%2Fb%20c", TAB_ROUTES.explorer),
    "a/b c",
  );
  assert.equal(
    matchRouteId("/dashboard/workspace/%E0%A4%A", TAB_ROUTES.explorer),
    "%E0%A4%A",
  );
  assert.equal(matchRouteId("/dashboard/workspace/", TAB_ROUTES.explorer), null);
  assert.equal(
    matchRouteId("/dashboard/workspaces/ws-123", TAB_ROUTES.explorer),
    null,
  );
});

test("parseDashboardRoute resolves tab and id from pathname", () => {
  assert.deepEqual(parseDashboardRoute("/dashboard/workspace/ws-1"), {
    tab: "explorer",
    id: "ws-1",
  });
  assert.deepEqual(parseDashboardRoute("/dashboard/channel/lox_tank_pressure"), {
    tab: "channels",
    id: "lox_tank_pressure",
  });
  assert.deepEqual(parseDashboardRoute("/dashboard/device/compute-node-1"), {
    tab: "devices",
    id: "compute-node-1",
  });
  assert.equal(parseDashboardRoute("/dashboard"), null);
});

test("sanitizeChannelKey produces URL-safe signal keys", () => {
  assert.equal(sanitizeChannelKey("lox_tank_pressure"), "lox_tank_pressure");
  assert.equal(sanitizeChannelKey("lox tank pressure"), "lox_tank_pressure");
  assert.equal(sanitizeChannelKey("bus-a/voltage?1"), "busavoltage1");
  assert.equal(sanitizeChannelKey("IMU_01  gyro.xyz!"), "IMU_01_gyroxyz");
});

test("isValidChannelKey accepts only alphanumeric and underscore characters", () => {
  assert.equal(isValidChannelKey("lox_tank_pressure"), true);
  assert.equal(isValidChannelKey("BusA_1"), true);
  assert.equal(isValidChannelKey(""), false);
  assert.equal(isValidChannelKey("has space"), false);
  assert.equal(isValidChannelKey("has-dash"), false);
  assert.equal(isValidChannelKey("has/slash"), false);
});

test("findLeafNode and findDeviceSpec ignore groups/roots and resolve leaves", () => {
  const rows = [
    { id: "r", parent_id: null, name: "Workspaces", type: "ROOT" },
    { id: "g1", parent_id: "r", name: "Ops", type: "GROUP" },
    { id: "n1", parent_id: "g1", name: "Main", type: "GRID" },
  ];
  assert.equal(findLeafNode(rows, "r"), null);
  assert.equal(findLeafNode(rows, "g1"), null);
  assert.equal(findLeafNode(rows, "n1")?.name, "Main");
  assert.equal(findDeviceSpec("compute-node-1")?.name, "Compute Node 1");
  assert.equal(findDeviceSpec("missing"), null);
});
