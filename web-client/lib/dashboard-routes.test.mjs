import assert from "node:assert/strict";
import test from "node:test";
import {
  TAB_ROUTES,
  itemHref,
  matchRouteId,
  parseDashboardRoute,
} from "./dashboard-routes.ts";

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
