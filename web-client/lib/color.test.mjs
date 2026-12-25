import assert from "node:assert/strict";
import test from "node:test";
import { hasVisibleAlpha, hexToHsva, hsvaToHex, normalizeHexColor, parseHexRgba } from "./color.ts";

test("normalizeHexColor, parseHexRgba, hasVisibleAlpha, and HSVA round-trips", () => {
  assert.equal(normalizeHexColor("#FFF"), "#ffffff");
  assert.equal(normalizeHexColor("#ffff"), "#ffffff");
  assert.equal(normalizeHexColor("#f088"), "#ff008888");
  assert.equal(normalizeHexColor("abc"), "#aabbcc");
  assert.equal(normalizeHexColor(" #325DCD "), "#325dcd");
  assert.equal(normalizeHexColor("#325DCDFF"), "#325dcd");
  assert.equal(normalizeHexColor("#325DCD80"), "#325dcd80");
  assert.equal(normalizeHexColor("#12345"), null);
  assert.equal(normalizeHexColor("not-a-color"), null);

  assert.deepEqual(parseHexRgba("#325dcd"), { r: 50, g: 93, b: 205, a: 1 });
  assert.equal(hasVisibleAlpha("#325dcd"), true);
  assert.equal(hasVisibleAlpha("#325dcd00"), false);
  assert.equal(hasVisibleAlpha(undefined), false);

  assert.equal(hsvaToHex(hexToHsva("#325dcd")), "#325dcd");
  assert.equal(hsvaToHex(hexToHsva("#325dcd80")), "#325dcd80");
  assert.equal(hsvaToHex({ h: 210, s: 0, v: 1, a: 1 }), "#ffffff");
  assert.equal(hsvaToHex({ h: 0, s: 1, v: 1, a: 0 }), "#ff000000");
});
