import assert from "node:assert/strict";
import { test } from "node:test";
import { alphaOf, hexToHsva, hsvaToHex, normalizeHexColor } from "./color.ts";
import { itemPath, parseItemPath } from "./routes.ts";
import { formatBytes } from "./values.ts";

test("colours are normalised, and invalid ones are rejected", () => {
  assert.equal(normalizeHexColor(" F0A "), "#ff00aa");
  assert.equal(normalizeHexColor("#11223344"), "#11223344");
  assert.equal(normalizeHexColor("#112233FF"), "#112233");
  for (const invalid of ["", "#12", "#12345", "red"]) assert.equal(normalizeHexColor(invalid), null);
  assert.equal(alphaOf(null), 0);
  assert.equal(alphaOf("#000000"), 1);
});

test("colours survive the conversion used by the colour picker", () => {
  for (const hex of ["#000000", "#ffffff", "#ff0000", "#325dcd", "#4caf50", "#12345678"]) assert.equal(hsvaToHex(hexToHsva(hex)), hex);
});

test("page addresses lead back to their tab and item", () => {
  assert.deepEqual(parseItemPath(itemPath("channels", "a/b ü")), { tab: "channels", id: "a/b ü" });
  assert.deepEqual(parseItemPath("/dashboard/device/%E0%A4%A"), { tab: "devices", id: "%E0%A4%A" });
  assert.equal(parseItemPath("/dashboard"), null);
  assert.equal(parseItemPath("/dashboard/workspace/"), null);
});

test("sizes are shown in the largest unit that fits", () => {
  assert.deepEqual([0, 999, 1000, 12_345_678, 5e13].map(formatBytes), ["0 B", "999 B", "1.0 KB", "12.3 MB", "50000.0 GB"]);
});
