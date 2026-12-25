import assert from "node:assert/strict";
import test from "node:test";
import {
  TAB_ROUTES,
  adjustRefCounts,
  deriveNodeFormState,
  findDeviceSpec,
  findLeafNode,
  isValidChannelKey,
  itemHref,
  matchRouteId,
  parseDashboardRoute,
  resolveActiveTab,
  sanitizeChannelKey,
  toEditableNode,
} from "./nodes.ts";
import {
  ASSETS_PANEL_WIDTH_SPEC,
  SIDEBAR_WIDTH_SPEC,
  clampPanelWidth,
  panelWidthFromKey,
  resolvePanelWidth,
} from "./preferences.ts";

test("itemHref encodes dynamic segment IDs", () => {
  assert.equal(itemHref(TAB_ROUTES.explorer, "ws-123"), "/dashboard/workspace/ws-123");
  assert.equal(itemHref(TAB_ROUTES.explorer, "a/b c"), "/dashboard/workspace/a%2Fb%20c");
});

test("matchRouteId extracts first segment and handles edge cases", () => {
  assert.equal(matchRouteId("/dashboard/workspace/ws-123", TAB_ROUTES.explorer), "ws-123");
  assert.equal(matchRouteId("/dashboard/workspace/ws-123/edit", TAB_ROUTES.explorer), "ws-123");
  assert.equal(matchRouteId("/dashboard/workspace/a%2Fb%20c", TAB_ROUTES.explorer), "a/b c");
  assert.equal(matchRouteId("/dashboard/workspace/%E0%A4%A", TAB_ROUTES.explorer), "%E0%A4%A");
  assert.equal(matchRouteId("/dashboard/workspace/", TAB_ROUTES.explorer), null);
  assert.equal(matchRouteId("/dashboard/workspaces/ws-123", TAB_ROUTES.explorer), null);
});

test("parseDashboardRoute and resolveActiveTab resolve tab and id from pathname", () => {
  assert.deepEqual(parseDashboardRoute("/dashboard/workspace/ws-1"), { tab: "explorer", id: "ws-1" });
  assert.deepEqual(parseDashboardRoute("/dashboard/channel/lox_tank_pressure"), {
    tab: "channels",
    id: "lox_tank_pressure",
  });
  assert.deepEqual(parseDashboardRoute("/dashboard/device/compute-node-1"), {
    tab: "devices",
    id: "compute-node-1",
  });
  assert.equal(parseDashboardRoute("/dashboard"), null);

  assert.equal(
    resolveActiveTab("/dashboard/workspace/ws-1", { path: "/dashboard/workspace/ws-1", tab: "channels" }, "explorer"),
    "channels",
  );
  assert.equal(
    resolveActiveTab("/dashboard/device/compute-node-1", { path: "/dashboard/workspace/ws-1", tab: "channels" }, "explorer"),
    "devices",
  );
  assert.equal(resolveActiveTab("/dashboard", null, "runs"), "runs");
});

test("sanitizeChannelKey and isValidChannelKey validate URL-safe signal keys", () => {
  assert.equal(sanitizeChannelKey("lox_tank_pressure"), "lox_tank_pressure");
  assert.equal(sanitizeChannelKey("lox tank pressure"), "lox_tank_pressure");
  assert.equal(sanitizeChannelKey("bus-a/voltage?1"), "busavoltage1");
  assert.equal(sanitizeChannelKey("IMU_01  gyro.xyz!"), "IMU_01_gyroxyz");

  assert.equal(isValidChannelKey("lox_tank_pressure"), true);
  assert.equal(isValidChannelKey("BusA_1"), true);
  assert.equal(isValidChannelKey(""), false);
  assert.equal(isValidChannelKey("has space"), false);
  assert.equal(isValidChannelKey("has-dash"), false);
  assert.equal(isValidChannelKey("has/slash"), false);
});

test("findLeafNode, toEditableNode, deriveNodeFormState, adjustRefCounts, and findDeviceSpec", () => {
  const rows = [
    { id: "r", parent_id: null, name: "Workspaces", type: "ROOT" },
    { id: "g1", parent_id: "r", name: "Ops", type: "GROUP" },
    { id: "n1", parent_id: "g1", name: "Main", type: "GRID" },
  ];
  assert.equal(findLeafNode(rows, "r"), null);
  assert.equal(findLeafNode(rows, "g1"), null);
  assert.equal(findLeafNode(rows, "n1")?.name, "Main");
  assert.equal(toEditableNode(rows, "r"), null);
  assert.equal(toEditableNode(rows, "g1")?.type, "GROUP");
  assert.equal(findDeviceSpec("compute-node-1")?.name, "Compute Node 1");
  assert.equal(findDeviceSpec("missing"), null);

  const channelForm = deriveNodeFormState({
    type: "DATA",
    typeLabel: "Data",
    supportsKey: true,
    isEdit: false,
    customKey: null,
    customName: null,
    parentId: "r",
    pending: false,
  });
  assert.equal(channelForm.showKey, true);
  assert.equal(channelForm.keyValue, "untitled_data");
  assert.equal(channelForm.name, "untitled_data");
  assert.equal(channelForm.canSubmit, true);

  let counts = adjustRefCounts(new Map(), ["a", "b"], 1);
  counts = adjustRefCounts(counts, ["a"], 1);
  counts = adjustRefCounts(counts, ["a", "b"], -1);
  assert.deepEqual([...counts.entries()], [["a", 1]]);
});

test("sidebar and assets panel width clamping and keyboard resizing", () => {
  assert.equal(clampPanelWidth(100, SIDEBAR_WIDTH_SPEC), 180);
  assert.equal(clampPanelWidth(900, SIDEBAR_WIDTH_SPEC), 600);
  assert.equal(clampPanelWidth(500, SIDEBAR_WIDTH_SPEC, 600), 368);
  assert.equal(resolvePanelWidth(NaN, SIDEBAR_WIDTH_SPEC), SIDEBAR_WIDTH_SPEC.defaultWidth);
  assert.equal(panelWidthFromKey("ArrowLeft", 300, 1280, SIDEBAR_WIDTH_SPEC), 284);
  assert.equal(panelWidthFromKey("ArrowRight", 300, 1280, SIDEBAR_WIDTH_SPEC), 316);
  assert.equal(panelWidthFromKey("Home", 420, 1280, SIDEBAR_WIDTH_SPEC), SIDEBAR_WIDTH_SPEC.defaultWidth);
  assert.equal(panelWidthFromKey("Enter", 300, 1280, SIDEBAR_WIDTH_SPEC), null);

  assert.equal(clampPanelWidth(100, ASSETS_PANEL_WIDTH_SPEC), 220);
  assert.equal(clampPanelWidth(900, ASSETS_PANEL_WIDTH_SPEC), 720);
  assert.equal(resolvePanelWidth(NaN, ASSETS_PANEL_WIDTH_SPEC), ASSETS_PANEL_WIDTH_SPEC.defaultWidth);
  assert.equal(panelWidthFromKey("ArrowLeft", 400, 1280, ASSETS_PANEL_WIDTH_SPEC), 416);
  assert.equal(panelWidthFromKey("ArrowRight", 400, 1280, ASSETS_PANEL_WIDTH_SPEC), 384);
  assert.equal(panelWidthFromKey("Home", 520, 1280, ASSETS_PANEL_WIDTH_SPEC), ASSETS_PANEL_WIDTH_SPEC.defaultWidth);
});
