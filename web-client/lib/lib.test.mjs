import assert from "node:assert/strict";
import { test } from "node:test";
import { createSymbol } from "../features/schematic/symbols/symbol.ts";
import { canvasColors } from "../features/schematic/model/style.ts";
import { alphaOf, hexToHsva, hsvaToHex, normalizeHexColor } from "./color.ts";
import { itemPath, parseItemPath, SETTINGS } from "./routes.ts";
import { parseTheme } from "./theme.ts";
import { formatBytes, formatDuration, nextStep, parseDuration, parseNumber } from "./values.ts";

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
  assert.deepEqual(parseItemPath(SETTINGS), { tab: "settings", id: "users" });
  assert.equal(parseItemPath("/dashboard"), null);
  assert.equal(parseItemPath("/dashboard/workspace/"), null);
});

test("sizes are shown in the largest unit that fits", () => {
  assert.deepEqual([0, 999, 1000, 12_345_678, 5e13].map(formatBytes), ["0 B", "999 B", "1.0 KB", "12.3 MB", "50000.0 GB"]);
});

test("number fields read numbers and sums, and nothing else", () => {
  const read = { 12: 12, " -3,5 ": -3.5, ".5": 0.5, "1e3": 1000, "120+10": 130, "10-2-3": 5, "3*(40-5)": 105, "100/4+2*3": 31, "2*-3": -6 };
  for (const [text, value] of Object.entries(read)) assert.equal(parseNumber(text), value, text);
  for (const invalid of ["", " ", "abc", "1/0", "0/0", "2+", "(2", "2)", "1 px", "2**3", "Infinity"])
    assert.equal(parseNumber(invalid), null, invalid);
});

async function openPage(t, path, failing, saved = {}) {
  const values = new Map(Object.entries(saved));
  const call = (method, run) => {
    if (failing.has(method)) throw new Error("The storage is blocked or full");
    return run();
  };
  const localStorage = {
    getItem: (key) => call("getItem", () => values.get(key) ?? null),
    setItem: (key, text) => call("setItem", () => void values.set(key, text)),
    removeItem: (key) => call("removeItem", () => void values.delete(key)),
  };
  const before = { window: globalThis.window, StorageEvent: globalThis.StorageEvent };
  t.after(() => {
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) delete globalThis[name];
      else globalThis[name] = value;
    }
  });
  globalThis.window = Object.assign(new EventTarget(), { localStorage });
  globalThis.StorageEvent = class extends Event {
    constructor(type, { key = null, storageArea = null } = {}) {
      super(type);
      Object.assign(this, { key, storageArea });
    }
  };
  const changeInOtherTab = (key, text) => {
    if (key === null) values.clear();
    else values.set(key, text);
    window.dispatchEvent(new StorageEvent("storage", { key, storageArea: localStorage }));
  };
  return { module: await import(`${path}?page=${pages++}`), values, changeInOtherTab };
}
let pages = 0;
const BLOCKED = ["getItem", "setItem", "removeItem"];

test("a value is kept in memory while the browser blocks the storage", async (t) => {
  const { module } = await openPage(t, "./storage.ts", new Set(BLOCKED));
  const seen = [];
  module.subscribeStored("open", () => seen.push(module.readStored("open")));
  assert.equal(module.readStored("open"), undefined);
  for (const value of [false, true, null]) assert.equal(module.writeStored("open", value), false);
  assert.deepEqual(seen, [false, true, undefined]);
});

test("a value that does not fit in the storage wins until a newer one is stored", async (t) => {
  const failing = new Set(["setItem"]);
  const { module, values, changeInOtherTab } = await openPage(t, "./storage.ts", failing, { size: "200" });
  const { readStored, writeStored } = module;
  assert.equal(writeStored("size", 300), false);
  assert.deepEqual([readStored("size"), values.get("size")], [300, "200"]);

  changeInOtherTab("other", "1");
  assert.equal(readStored("size"), 300);
  changeInOtherTab("size", "400");
  assert.equal(readStored("size"), 400);

  writeStored("size", 300);
  const seen = [];
  module.subscribeStored("size", () => seen.push(readStored("size")));
  changeInOtherTab(null);
  assert.deepEqual(seen, [undefined]);

  writeStored("size", 300);
  assert.equal(writeStored("size", null), true);
  assert.equal(readStored("size"), undefined);

  writeStored("size", 300);
  failing.clear();
  assert.equal(writeStored("size", 500), true);
  values.set("size", "600");
  assert.equal(readStored("size"), 600);
});

test("the symbol library keeps symbols that the browser could not store", async (t) => {
  const { module } = await openPage(t, "../features/schematic/symbols/library.ts", new Set(BLOCKED));
  const { symbolLibrary } = module;
  const [first, second] = ["First", "Second"].map((name) =>
    createSymbol({ name, svg: '<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="15" stroke="#fff"/></svg>' }, new Set()),
  );
  let changes = 0;
  symbolLibrary.subscribe(() => changes++);
  assert.equal(symbolLibrary.save([first]), false);
  assert.equal(symbolLibrary.save([second]), false);
  assert.deepEqual([symbolLibrary.get("first"), symbolLibrary.get("second")], [first, second]);
  assert.equal(changes, 4);

  symbolLibrary.remove("first");
  symbolLibrary.remove("second");
  assert.deepEqual(symbolLibrary.list(), symbolLibrary.listBuiltIn());
});

test("without a browser, nothing is kept", async () => {
  const { readStored, writeStored } = await import("./storage.ts?nowindow");
  assert.equal(writeStored("open", false), false);
  assert.equal(readStored("open"), undefined);
});

test("theme selection updates storage, the document attribute, and the canvas palette", async (t) => {
  assert.equal(parseTheme("high-contrast"), "high-contrast");
  assert.equal(parseTheme("unknown"), "default");
  assert.equal(canvasColors("default").surface, "#101010");
  assert.equal(canvasColors("high-contrast").surface, "#000000");
  assert.equal(canvasColors("high-contrast").card, "#101010");

  const dataset = {};
  const previousDocument = globalThis.document;
  t.after(() => {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  });
  globalThis.document = { documentElement: { dataset } };

  const { module, values, changeInOtherTab } = await openPage(t, "./theme.ts", new Set());
  const seen = [];
  const stop = module.subscribeTheme(() => seen.push(module.readTheme()));

  module.setTheme("high-contrast");
  assert.equal(dataset.theme, "high-contrast");
  assert.equal(values.get(module.THEME_KEY), '"high-contrast"');
  assert.equal(module.readTheme(), "high-contrast");

  module.setTheme("default");
  assert.equal(dataset.theme, undefined);
  assert.equal(values.has(module.THEME_KEY), false);

  changeInOtherTab(module.THEME_KEY, '"high-contrast"');
  assert.equal(dataset.theme, "high-contrast");
  assert.deepEqual(seen, ["high-contrast", "default", "high-contrast"]);
  stop();
});

test("a typed time can have hours, minutes and seconds, and is written the same way", () => {
  const read = { "45s": 45, 90: 90, "1h 30m": 5400, "1.5h": 5400, "1,5H": 5400, "10 min": 600, "2h5s": 7205, "10*60": 600, "1d 6h": 108_000 };
  for (const [text, seconds] of Object.entries(read)) assert.equal(parseDuration(text), seconds, text);
  for (const invalid of ["", " ", "m", "5x", "30m 1h", "1:30", "abc"]) assert.equal(parseDuration(invalid), null, invalid);
  assert.deepEqual([30, 60, 900, 3600, 5400, 86_399, 108_000].map(formatDuration), ["30s", "1m", "15m", "1h", "1h 30m", "23h 59m 59s", "1d 6h"]);
});

test("stepping through presets picks the next value and stops at the ends", () => {
  const steps = [10, 30, 60];
  assert.deepEqual(
    [5, 10, 25, 60, 90].map((value) => nextStep(steps, value, 1)),
    [10, 30, 30, 60, 90],
  );
  assert.deepEqual(
    [5, 10, 25, 60, 90].map((value) => nextStep(steps, value, -1)),
    [5, 10, 10, 30, 60],
  );
});

test("a held interaction survives pointercancel until released", async (t) => {
  const previousElement = globalThis.Element;
  t.after(() => {
    if (previousElement === undefined) delete globalThis.Element;
    else globalThis.Element = previousElement;
  });
  globalThis.Element = class {};

  const { module } = await openPage(t, "./interaction.ts", new Set());
  window.dispatchEvent(new Event("pointerdown"));
  const id = module.currentInteraction();
  assert.notEqual(id, null);

  const release = module.holdInteraction();
  window.dispatchEvent(new Event("pointercancel"));
  assert.equal(module.currentInteraction(), id);

  release();
  release();
  assert.equal(module.currentInteraction(), null);
});
