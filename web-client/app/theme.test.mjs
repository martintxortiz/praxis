import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { SEQUENCE_COLORS } from "../features/schematic/widgets/sequence.ts";
import { canvasColors } from "../features/schematic/model/style.ts";
import { OTHER_COLOR, withColors } from "../features/storage/data.ts";
import { contrastOf, readableOn, visibleOn } from "../lib/color.ts";
import { THEMES } from "../lib/theme.ts";

const css = readFileSync(new URL("./globals.css", import.meta.url), "utf8");
const colorsIn = (start) => {
  const from = css.indexOf(start);
  assert.notEqual(from, -1, start);
  return Object.fromEntries([...css.slice(from, css.indexOf("\n}", from)).matchAll(/--color-([\w-]+): (#[0-9a-f]{6});/g)].map(([, name, color]) => [name, color]));
};
const dark = colorsIn("@theme {");
const themeColors = { dark, darker: { ...dark, ...colorsIn('[data-theme="darker"]') }, light: { ...dark, ...colorsIn('[data-theme="light"]') } };

const TEXT = 4.5;
const LINE = 3;
const EDGE = 1.5;
const FILL = 1.15;

// The foregrounds of each kind, and every background that they are shown on.
const PAGE = ["surface", "surface-hover", "surface-active"];
const DIALOG = ["surface-dialog", "surface-section", "field", "field-hover"];
const PAIRS = [
  [TEXT, ["neutral-50", "neutral-100", "neutral-200", "neutral-300"], [...PAGE, ...DIALOG, "surface-control", "surface-raised", "surface-raised-hover", "popup", "popup-hover"]],
  [TEXT, ["neutral-400"], [...PAGE, ...DIALOG, "surface-control", "surface-raised", "popup"]],
  [TEXT, ["neutral-500"], PAGE],
  [LINE, ["neutral-600"], [...PAGE, "surface-dialog", "surface-control", "popup"]],
  [TEXT, ["danger"], ["surface", "surface-hover", "surface-dialog", "field", "popup"]],
  [TEXT, ["connected", "connecting"], ["surface", "popup"]],
  [LINE, ["danger", "connected", "connecting"], ["surface-dialog", "popup-hover"]],
  [TEXT, ["surface"], ["neutral-100", "danger", "connecting"]],
  [TEXT, ["accent-light"], ["surface", "surface-dialog"]],
  [LINE, ["accent-light"], [...PAGE, ...DIALOG]],
  [LINE, ["accent"], ["surface"]],
  [LINE, ["reading"], ["surface-hover", "surface-control"]],
  [EDGE, ["line-strong"], ["surface", "surface-hover", "surface-dialog", "popup"]],
  [EDGE, ["line"], ["surface"]],
  // Boxes that must stand out from what is behind them.
  [FILL, ["surface-hover", "surface-active", "line-subtle"], ["surface"]],
  [FILL, ["surface-section", "surface-control", "surface-raised", "field", "field-hover"], ["surface-dialog"]],
  [FILL, ["surface-raised"], ["surface-hover"]],
  [FILL, ["surface-raised-hover"], ["surface-raised"]],
  [FILL, ["popup-hover"], ["popup"]],
];

for (const theme of THEMES) {
  test(`everything in the ${theme} theme can be told apart from its background`, () => {
    const colors = themeColors[theme];
    const check = (minimum, name, color, on, background) => {
      const contrast = contrastOf(color, background);
      assert.ok(contrast >= minimum, `${name} ${color} on ${on} ${background} is ${contrast.toFixed(2)}, less than ${minimum}`);
    };
    for (const [minimum, names, backgrounds] of PAIRS) {
      for (const name of names) for (const on of backgrounds) check(minimum, name, colors[name], on, colors[on]);
    }
    check(TEXT, "white", "#ffffff", "accent", colors.accent);

    const canvas = Object.fromEntries(Object.entries(canvasColors(theme)).map(([name, color]) => [name, color.slice(0, 7)]));
    assert.equal(canvas.surface, colors.surface);
    assert.equal(canvas.card, colors["surface-hover"], "a card has the color of its picture in the panel");
    for (const name of ["text", "title", "muted"]) for (const on of ["surface", "card", "legend"]) check(TEXT, name, canvas[name], on, canvas[on]);
    for (const name of ["reading", "stale"]) check(TEXT, name, canvas[name], "legend", canvas.legend);
    check(TEXT, "muted", canvas.muted, "track", canvas.track);
    check(TEXT, "text", canvas.text, "toggleActive", canvas.toggleActive);
    check(LINE, "hidden", canvas.hidden, "legend", canvas.legend);
    check(LINE, "muted", canvas.muted, "sequenceIdle", canvas.sequenceIdle);
    for (const name of ["line", "accent", "focus", "stale"]) check(LINE, name, canvas[name], "surface", canvas.surface);
    for (const name of ["grid", "track", "toggleActive", "sequenceIdle"]) check(FILL, name, canvas[name], "card", canvas.card);
    for (const [state, fill] of Object.entries(SEQUENCE_COLORS)) check(TEXT, `the icon of ${state}`, readableOn(fill), state, fill);

    const devices = Array.from({ length: 8 }, (_, i) => ({ device: `${i}` }));
    for (const color of [...withColors(new Map(), devices).values(), OTHER_COLOR]) check(LINE, "recorded data", color, "surface", colors.surface);
  });
}

test("a picked color gets the nearest shade that can be seen", () => {
  assert.equal(visibleOn("#facc15", "#101010"), "#facc15", "it is visible already");
  for (const [color, background, contrast] of [
    ["#facc15", "#ffffff", 3],
    ["#ffffff", "#eeeeee", 4.5],
    ["#222222", "#101010", 3],
    ["#000000", "#000000", 4.5],
  ]) {
    const shade = visibleOn(color, background, contrast);
    assert.ok(contrastOf(shade, background) >= contrast, `${color} on ${background}`);
    assert.ok(contrastOf(shade, background) < contrast * 1.2, `${shade} is not further away than it must be`);
  }
  assert.equal(visibleOn("#ffffff80", "#ffffff").slice(7), "80", "the opacity stays");
});
