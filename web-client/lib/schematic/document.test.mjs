import assert from "node:assert/strict";
import test from "node:test";
import {
  ASSET_DRAG_MIME,
  LIMITS,
  RESIZE_HANDLES,
  SCHEMATIC_STYLE,
  VALVE_SIZE_PX,
  WIDGET_COMPACT_MIN_WIDTH,
  WIDGET_MIN_HEIGHT,
  applyConnectionPropertyPatch,
  applyWidgetPropertyPatch,
  clampBorderRadius,
  clampBorderWidth,
  clampConnectionWidth,
  clampLabelSize,
  clampWidgetDimension,
  cloneConnectionsForPaste,
  cloneWidgetsForPaste,
  cloneWidgetsForPasteAt,
  createClipboardSnapshot,
  createSymbolFromSvg,
  createWidgetFromAsset,
  createWidgetsFromChannels,
  exportSymbolsToJson,
  filterAssetFolders,
  getCardMetrics,
  getChevronDepth,
  getConnectionArrow,
  getConnectionLabel,
  getConnectionLabelSize,
  getConnectionLineStyle,
  getConnectionShowLabel,
  getConnectionStrokeColor,
  getConnectionStrokeWidth,
  getDefaultValveStrokeWidth,
  getLabelHorizontalInsets,
  getSymbolById,
  getValveDimensions,
  getWidgetBorderRadius,
  getWidgetBorderWidth,
  getWidgetDefaultPortT,
  getWidgetFillColor,
  getWidgetLabel,
  getWidgetLabelDirection,
  getWidgetLabelPosition,
  getWidgetLabelSize,
  getWidgetMinSize,
  getWidgetMirror,
  getWidgetPortRadius,
  getWidgetSequenceState,
  getWidgetSequenceSubtitle,
  getWidgetShowLabel,
  getWidgetStrokeColor,
  getWidgetTextAlign,
  getWidgetToggleLeft,
  getWidgetToggleRight,
  getWidgetToggleValue,
  getWidgetValueSize,
  getWidgetValveOrientation,
  getWidgetValveRotation,
  getWidgetValveSize,
  getWidgetValveState,
  getZOrderAvailability,
  hasDraggedAsset,
  hitTestSequenceButton,
  hitTestToggleButton,
  hitTestWidget,
  isAspectLockedWidget,
  isInteractiveValveWidget,
  isSequenceWidget,
  isToggleWidget,
  layoutBoxLabelBadge,
  layoutConnectionLabelBadge,
  measureLabelSize,
  measureSequenceSize,
  measureToggleSize,
  measureWidgetRect,
  normalizeRotation,
  parseSchematicConnections,
  parseSchematicWidgets,
  parseSvgSymbol,
  parseSymbolCatalogJson,
  pruneOrphanConnections,
  readDraggedAsset,
  removeCustomSymbol,
  reorderItems,
  resetCustomSymbols,
  resizeRectFromDrag,
  resolveWidgetSymbol,
  reverseConnections,
  setWidgetSequenceState,
  setWidgetToggleValue,
  toggleWidgetValveState,
  upsertCustomSymbols,
  writeDraggedAsset,
} from "./index.ts";

test("parseSchematicWidgets validates, strips unknown keys, and deduplicates", () => {
  assert.deepEqual(parseSchematicWidgets(null), []);
  assert.deepEqual(parseSchematicWidgets({}), []);

  const parsed = parseSchematicWidgets([
    { id: "w1", channel: "ch1", x: 10, y: -20, width: 140, height: 60, title: "T", unit: "V", precision: 2, extra: true },
    { id: "w1", channel: "ch1", x: 99, y: 99 },
    { id: "", channel: "ch2", x: 0, y: 0 },
    { id: "w3", channel: "ch3", x: Number.NaN, y: 0 },
    { id: "w4", channel: "ch4", x: 5, y: 6, width: -10, precision: 99 },
  ]);

  assert.deepEqual(parsed, [
    { id: "w1", channel: "ch1", x: 10, y: -20, width: 140, height: 60, title: "T", unit: "V", precision: 2 },
    { id: "w4", channel: "ch4", x: 5, y: 6 },
  ]);
});

test("box asset DnD, creation, parsing, hollow hit-test, and small-size resizing", () => {
  const store = new Map();
  const dt = {
    get types() { return [...store.keys()]; },
    setData: (type, value) => store.set(type, value),
    getData: (type) => store.get(type) ?? "",
  };
  assert.equal(hasDraggedAsset(dt), false);
  writeDraggedAsset(dt, "box");
  assert.equal(hasDraggedAsset(dt), true);
  assert.equal(readDraggedAsset(dt), "box");
  store.set(ASSET_DRAG_MIME, "unknown");
  assert.equal(readDraggedAsset(dt), null);

  const box = createWidgetFromAsset("box", { x: 200, y: 150 }, () => "box-1");
  assert.deepEqual(box, { id: "box-1", kind: "asset", asset: "box", x: 140, y: 70, width: 120, height: 160 });

  const card = { id: "card-1", channel: "ch1", x: 160, y: 110, width: 80, height: 56 };
  assert.equal(hitTestWidget([card, box], { x: 180, y: 130 }, measureWidgetRect)?.id, "card-1");
  assert.equal(hitTestWidget([card, box], { x: 142, y: 130 }, measureWidgetRect)?.id, "box-1");
  assert.equal(hitTestWidget([card, box], { x: 200, y: 85 }, measureWidgetRect)?.id, "box-1");

  const se = RESIZE_HANDLES.find((h) => h.id === "se");
  assert.ok(se);
  assert.deepEqual(resizeRectFromDrag(measureWidgetRect(box), se, -96, -136, getWidgetMinSize(box)), {
    x: 140,
    y: 70,
    width: 24,
    height: 24,
  });
  assert.deepEqual(resizeRectFromDrag(measureWidgetRect(box), se, -200, -200, getWidgetMinSize(box)), {
    x: 140,
    y: 70,
    width: LIMITS.assetMinSize,
    height: LIMITS.assetMinSize,
  });

  assert.deepEqual(
    parseSchematicWidgets([
      { ...box, extra: 123 },
      { id: "bad-asset", kind: "asset", asset: "circle", x: 0, y: 0, width: 50, height: 50 },
      { id: "zero-box", kind: "asset", asset: "box", x: 0, y: 0, width: 0, height: 50 },
      { id: "bad-kind", kind: "weird", channel: "c1", x: 0, y: 0 },
      { id: "w1", channel: "c1", x: 10, y: 20 },
    ]),
    [box, { id: "w1", channel: "c1", x: 10, y: 20 }],
  );

  const dropped = createWidgetsFromChannels(
    [{ id: "1", key: "k1", name: "Ch 1" }, { id: "2", key: "k2", name: "Ch 2" }],
    { x: 100, y: 100 },
    (ch) => `id-${ch}`,
  );
  assert.equal(dropped.length, 2);
  assert.equal(dropped[0].id, "id-k1");
  assert.ok(dropped[1].y > dropped[0].y + 56);
});

test("widget property helpers, clamping, patching, box label layout, and asset folder filtering", () => {
  assert.equal(clampBorderWidth(-4), LIMITS.borderWidth[0]);
  assert.equal(clampBorderWidth(99), LIMITS.borderWidth[1]);
  assert.equal(clampBorderWidth(1.567), 1.57);
  assert.equal(clampBorderWidth(Number.NaN), null);
  assert.equal(clampBorderRadius(-2), LIMITS.borderRadius[0]);
  assert.equal(clampBorderRadius(999), LIMITS.borderRadius[1]);
  assert.equal(clampBorderRadius(12.345), 12.35);
  assert.equal(clampLabelSize(2), LIMITS.labelSize[0]);
  assert.equal(clampLabelSize(200), LIMITS.labelSize[1]);
  assert.equal(clampWidgetDimension(4), LIMITS.assetMinSize);

  const box = createWidgetFromAsset("box", { x: 100, y: 100 }, () => "box-1");
  const card = { id: "card-1", channel: "ch_temp", title: "Temp", x: 0, y: 0 };
  const widgets = [box, card];

  assert.equal(getWidgetLabel(box), "");
  assert.equal(getWidgetShowLabel(box), false);
  assert.equal(getWidgetLabelPosition(box), "bottom");
  assert.equal(getWidgetLabelSize(box), SCHEMATIC_STYLE.boxLabelFontSize);
  assert.equal(getWidgetFillColor(box), null);
  assert.equal(getWidgetStrokeColor(box), SCHEMATIC_STYLE.boxStroke);
  assert.equal(getWidgetBorderWidth(box), SCHEMATIC_STYLE.boxBorderWidth);
  assert.equal(getWidgetBorderRadius(box), SCHEMATIC_STYLE.cornerRadius);
  assert.equal(getWidgetLabel(card), "Temp");
  assert.equal(getWidgetFillColor(card), SCHEMATIC_STYLE.background);
  assert.equal(getWidgetBorderWidth(card), 0);

  const updated = applyWidgetPropertyPatch(widgets, new Set(["box-1"]), {
    label: "LOX Tank",
    showLabel: true,
    labelPosition: "top",
    labelSize: 28,
    fillColor: "#112233",
    strokeColor: "#F00",
    borderWidth: 4,
    borderRadius: 12,
  });
  assert.deepEqual(updated[0], {
    ...box,
    label: "LOX Tank",
    showLabel: true,
    labelPosition: "top",
    labelSize: 28,
    fillColor: "#112233",
    strokeColor: "#ff0000",
    borderWidth: 4,
    borderRadius: 12,
  });
  assert.equal(updated[1], card);
  assert.equal(layoutBoxLabelBadge(updated[0])?.fontSize, 28);

  const underCard = { id: "card-u", channel: "ch_u", x: 50, y: 50, width: 80, height: 56 };
  assert.equal(hitTestWidget([underCard, updated[0]], { x: 80, y: 70 }, measureWidgetRect)?.id, "box-1");
  assert.equal(hitTestWidget([underCard, { ...updated[0], fillColor: "#11223300" }], { x: 80, y: 70 }, measureWidgetRect)?.id, "card-u");

  const reset = applyWidgetPropertyPatch(updated, new Set(["box-1"]), {
    label: "",
    showLabel: false,
    labelPosition: "bottom",
    labelSize: SCHEMATIC_STYLE.boxLabelFontSize,
    fillColor: "",
    strokeColor: "#ffffff",
    borderWidth: SCHEMATIC_STYLE.boxBorderWidth,
    borderRadius: SCHEMATIC_STYLE.cornerRadius,
  });
  assert.deepEqual(reset[0], box);
  assert.equal(applyWidgetPropertyPatch(reset, new Set(["box-1"]), { strokeColor: "#ffffff" }), reset);

  const updatedCard = applyWidgetPropertyPatch(widgets, new Set(["card-1"]), {
    label: "Chamber Pressure",
    channel: "ch_press",
    unit: "bar",
    fillColor: "#222",
    strokeColor: "#00ff88",
    borderWidth: 1.5,
    borderRadius: 8,
  });
  assert.deepEqual(updatedCard[1], {
    ...card,
    channel: "ch_press",
    title: "Chamber Pressure",
    unit: "bar",
    fillColor: "#222222",
    strokeColor: "#00ff88",
    borderWidth: 1.5,
    borderRadius: 8,
  });

  const sizedBox = applyWidgetPropertyPatch([box], new Set(["box-1"]), { width: 240, height: 90 })[0];
  assert.equal(sizedBox.width, 240);
  assert.equal(sizedBox.height, 90);

  const valueWidget = createWidgetFromAsset("value", { x: 100, y: 100 }, () => "val-1");
  assert.equal(valueWidget.channel, "");
  assert.equal(valueWidget.title, "Value");
  assert.equal(getWidgetShowLabel(valueWidget), true);
  assert.equal(getWidgetTextAlign(valueWidget), "left");
  assert.equal(getWidgetValueSize(valueWidget), "md");

  const xsValue = applyWidgetPropertyPatch([valueWidget], new Set(["val-1"]), { size: "xs" })[0];
  assert.equal(getWidgetValueSize(xsValue), "xs");
  assert.equal(measureWidgetRect(xsValue, "15.2").height, getCardMetrics("xs").minHeight);

  const styledValue = applyWidgetPropertyPatch([valueWidget], new Set(["val-1"]), { align: "center", size: "lg" })[0];
  assert.equal(measureWidgetRect(styledValue, "15.2").height, getCardMetrics("lg").minHeight);
  assert.deepEqual(parseSchematicWidgets([{ ...valueWidget, align: "justify", size: "huge" }]), [valueWidget]);

  const compactValue = applyWidgetPropertyPatch([valueWidget], new Set(["val-1"]), { showLabel: false, unit: "bar" })[0];
  const compactH = getCardMetrics("md").compactMinHeight;
  assert.deepEqual(getWidgetMinSize(compactValue), { minWidth: WIDGET_COMPACT_MIN_WIDTH, minHeight: compactH });
  assert.equal(measureWidgetRect(compactValue, "15.2").height, compactH);

  const expandedValue = applyWidgetPropertyPatch([compactValue], new Set(["val-1"]), { showLabel: true })[0];
  assert.equal(expandedValue.showLabel, undefined);
  assert.equal(measureWidgetRect(expandedValue, "15.2").height, WIDGET_MIN_HEIGHT);

  assert.equal(layoutBoxLabelBadge(box), null);
  assert.equal(layoutBoxLabelBadge({ ...box, showLabel: true, label: "   " }), null);
  assert.equal(layoutBoxLabelBadge({ ...box, label: "FUEL", showLabel: true })?.y, box.y + box.height + 12);
  const topBadge = layoutBoxLabelBadge({ ...box, label: "FUEL", showLabel: true, labelPosition: "top" });
  assert.ok(topBadge && topBadge.y + topBadge.height === box.y - 12);
  const leftBadge = layoutBoxLabelBadge({ ...box, label: "FUEL", showLabel: true, labelPosition: "left" });
  assert.ok(leftBadge && leftBadge.x + leftBadge.width === box.x - 12);
  assert.equal(layoutBoxLabelBadge({ ...box, label: "FUEL", showLabel: true, labelPosition: "right" })?.x, box.x + box.width + 12);

  assert.equal(filterAssetFolders("").length, 6);
  assert.equal(filterAssetFolders("shape")[0]?.name, "Shapes");
  assert.equal(filterAssetFolders("box")[0]?.items[0]?.id, "box");
  assert.equal(filterAssetFolders("value")[0]?.name, "Telemetry");
  assert.equal(filterAssetFolders("controls")[0]?.name, "Controls");
  assert.deepEqual(
    filterAssetFolders("controls")[0]?.items.map((i) => i.id),
    ["toggle", "sequence"],
  );
  assert.equal(filterAssetFolders("valve")[0]?.name, "Valves");
  assert.deepEqual(
    filterAssetFolders("valve")[0]?.items.map((i) => i.id),
    ["flow-valve", "round-top-valve", "diaphragm-valve", "diaphragm-valve-bracket", "angle-valve", "check-valve"],
  );
  assert.equal(filterAssetFolders("bracket")[0]?.items[0]?.id, "diaphragm-valve-bracket");
  assert.equal(filterAssetFolders("piping")[0]?.name, "Piping");
  assert.deepEqual(
    filterAssetFolders("piping")[0]?.items.map((i) => i.id),
    ["curved-flow", "diamond-filter"],
  );
  assert.equal(filterAssetFolders("propulsion")[0]?.name, "Propulsion");
  assert.deepEqual(
    filterAssetFolders("propulsion")[0]?.items.map((i) => i.id),
    ["nozzle", "engine", "thruster"],
  );
  assert.equal(filterAssetFolders("flow")[0]?.items[0]?.id, "flow-valve");
  assert.equal(filterAssetFolders("round")[0]?.items[0]?.id, "round-top-valve");
  assert.equal(filterAssetFolders("diaphragm")[0]?.items[0]?.id, "diaphragm-valve");
  assert.equal(filterAssetFolders("angle")[0]?.items[0]?.id, "angle-valve");
  assert.equal(filterAssetFolders("check")[0]?.items[0]?.id, "check-valve");
  assert.equal(filterAssetFolders("curved")[0]?.items[0]?.id, "curved-flow");
  assert.equal(filterAssetFolders("filter")[0]?.items[0]?.id, "diamond-filter");
  assert.deepEqual(filterAssetFolders("nonexistent"), []);
});

test("flow-valve asset creation, solid hit-test, centered size presets, orientation, label badge, and parsing", () => {
  const valve = createWidgetFromAsset("flow-valve", { x: 120, y: 120 }, () => "fv-1");
  assert.deepEqual(valve, {
    id: "fv-1",
    kind: "asset",
    asset: "flow-valve",
    x: 100,
    y: 100,
    width: VALVE_SIZE_PX.md,
    height: VALVE_SIZE_PX.md,
  });
  assert.equal(isAspectLockedWidget(valve), true);
  assert.equal(getWidgetValveOrientation(valve), "horizontal");
  assert.equal(getWidgetValveSize(valve), "md");
  assert.equal(isInteractiveValveWidget(valve), true);
  assert.equal(getWidgetValveState(valve), "open");
  assert.equal(getWidgetShowLabel(valve), true);
  assert.equal(getWidgetBorderWidth(valve), getDefaultValveStrokeWidth(40, 40, "flow-valve"));
  assert.equal(getWidgetPortRadius(valve), 20);
  assert.equal(layoutBoxLabelBadge(valve), null);

  // Toggling interactive flow-valve switches between open (default) and closed.
  const closed = toggleWidgetValveState([valve], "fv-1")[0];
  assert.equal(closed.valveState, "closed");
  assert.equal(getWidgetValveState(closed), "closed");
  assert.deepEqual(parseSchematicWidgets([closed, { ...valve, id: "fv-bad-state", valveState: "half" }]), [
    closed,
    { ...valve, id: "fv-bad-state" },
  ]);
  const reopened = toggleWidgetValveState([closed], "fv-1")[0];
  assert.equal(reopened.valveState, undefined);
  assert.equal(getWidgetValveState(reopened), "open");

  // Mirror property toggles cleanly on symbols, persists on parse, and mirrors off-center port alignment.
  const angle = createWidgetFromAsset("angle-valve", { x: 100, y: 100 }, () => "av-m");
  const origBottomT = getWidgetDefaultPortT(angle, "bottom");
  assert.equal(getWidgetMirror(angle), false);
  const mirrored = applyWidgetPropertyPatch([angle], new Set(["av-m"]), { mirror: true })[0];
  assert.equal(mirrored.mirror, true);
  assert.equal(getWidgetMirror(mirrored), true);
  assert.ok(Math.abs(getWidgetDefaultPortT(mirrored, "bottom") - (1 - origBottomT)) < 1e-6);
  const mirrored90 = applyWidgetPropertyPatch([mirrored], new Set(["av-m"]), { rotation: 90 })[0];
  assert.ok(Math.abs(getWidgetDefaultPortT(mirrored90, "left") - (1 - origBottomT)) < 1e-6);
  assert.deepEqual(
    parseSchematicWidgets([mirrored, { ...angle, id: "av-m-false", mirror: false }, { ...angle, id: "av-m-bad", mirror: "yes" }]),
    [mirrored, { ...angle, id: "av-m-false" }, { ...angle, id: "av-m-bad" }],
  );
  const unmirrored = applyWidgetPropertyPatch([mirrored], new Set(["av-m"]), { mirror: false })[0];
  assert.equal(unmirrored.mirror, undefined);
  assert.equal(getWidgetMirror(unmirrored), false);

  // Flow valve is solid-clickable in its interior (unlike hollow box).
  const underCard = { id: "card-u", channel: "ch_u", x: 90, y: 90, width: 80, height: 56 };
  assert.equal(hitTestWidget([underCard, valve], { x: 120, y: 120 }, measureWidgetRect)?.id, "fv-1");

  // Patching label, position, orientation, size, and style updates cleanly and keeps valve center fixed.
  const updated = applyWidgetPropertyPatch([valve], new Set(["fv-1"]), {
    label: "FV-101",
    labelPosition: "top",
    labelSize: 18,
    orientation: "vertical",
    size: "lg",
    fillColor: "#112233",
    strokeColor: "#00ff88",
    borderWidth: 2.5,
    borderRadius: 10,
  })[0];
  assert.deepEqual(updated, {
    id: "fv-1",
    kind: "asset",
    asset: "flow-valve",
    x: 92,
    y: 92,
    width: VALVE_SIZE_PX.lg,
    height: VALVE_SIZE_PX.lg,
    label: "FV-101",
    labelPosition: "top",
    labelSize: 18,
    orientation: "vertical",
    fillColor: "#112233",
    strokeColor: "#00ff88",
    borderWidth: 2.5,
  });
  assert.equal(updated.x + updated.width / 2, 120);
  assert.equal(updated.y + updated.height / 2, 120);
  assert.equal(getWidgetValveSize(updated), "lg");
  assert.equal(layoutBoxLabelBadge(updated)?.fontSize, 18);

  // Hiding label stores showLabel: false and suppresses badge.
  const hiddenLabel = applyWidgetPropertyPatch([updated], new Set(["fv-1"]), { showLabel: false })[0];
  assert.equal(hiddenLabel.showLabel, false);
  assert.equal(getWidgetShowLabel(hiddenLabel), false);
  assert.equal(layoutBoxLabelBadge(hiddenLabel), null);

  // Custom non-preset dimensions yield null preset until snapped back.
  assert.equal(getWidgetValveSize({ ...valve, width: 47, height: 47 }), null);
  const snappedXs = applyWidgetPropertyPatch([updated], new Set(["fv-1"]), { size: "xs" })[0];
  assert.equal(snappedXs.width, VALVE_SIZE_PX.xs);
  assert.equal(snappedXs.x + snappedXs.width / 2, 120);

  // Round-trip parsing preserves valid valve fields and strips invalid orientation/borderRadius.
  assert.deepEqual(
    parseSchematicWidgets([
      { ...hiddenLabel, borderRadius: 12, extra: true },
      { ...valve, id: "fv-bad-ori", orientation: "diagonal", showLabel: true },
    ]),
    [hiddenLabel, { ...valve, id: "fv-bad-ori" }],
  );

  // Resetting to defaults strips default fields.
  const reset = applyWidgetPropertyPatch([hiddenLabel], new Set(["fv-1"]), {
    label: "",
    showLabel: true,
    labelPosition: "bottom",
    labelSize: SCHEMATIC_STYLE.boxLabelFontSize,
    orientation: "horizontal",
    size: "md",
    fillColor: "",
    strokeColor: "#ffffff",
    borderWidth: getDefaultValveStrokeWidth(40, 40, "flow-valve"),
  })[0];
  assert.deepEqual(reset, valve);
});

test("round-top-valve and diaphragm-valve creation, orientation swap, sizing, and flow-axis port defaults", () => {
  const roundTop = createWidgetFromAsset("round-top-valve", { x: 120, y: 120 }, () => "rtv-1");
  const diaphragm = createWidgetFromAsset("diaphragm-valve", { x: 220, y: 120 }, () => "dv-1");

  assert.deepEqual(roundTop, {
    id: "rtv-1",
    kind: "asset",
    asset: "round-top-valve",
    x: 100,
    y: 104,
    width: 40,
    height: 32,
  });
  assert.deepEqual(diaphragm, {
    id: "dv-1",
    kind: "asset",
    asset: "diaphragm-valve",
    x: 200,
    y: 102,
    width: 40,
    height: 36,
  });

  for (const v of [roundTop, diaphragm]) {
    assert.equal(isAspectLockedWidget(v), true);
    assert.equal(getWidgetValveOrientation(v), "horizontal");
    assert.equal(getWidgetValveSize(v), "md");
    assert.equal(getWidgetShowLabel(v), true);
    assert.equal(getWidgetPortRadius(v), 0);
  }

  // Solid-clickable in interior (unlike hollow box).
  const underCard = { id: "card-u", channel: "ch_u", x: 90, y: 90, width: 160, height: 60 };
  assert.equal(hitTestWidget([underCard, roundTop], { x: 120, y: 120 }, measureWidgetRect)?.id, "rtv-1");
  assert.equal(hitTestWidget([underCard, diaphragm], { x: 220, y: 120 }, measureWidgetRect)?.id, "dv-1");

  // Switching orientation swaps width/height around center and updates flow-axis default port t.
  const rtSym = getSymbolById("round-top-valve");
  assert.ok(rtSym);
  assert.equal(getWidgetDefaultPortT(roundTop, "left"), rtSym.pinchY);
  assert.equal(getWidgetDefaultPortT(roundTop, "top"), 0.5);
  const verticalRT = applyWidgetPropertyPatch([roundTop], new Set(["rtv-1"]), { orientation: "vertical" })[0];
  assert.equal(verticalRT.width, 32);
  assert.equal(verticalRT.height, 40);
  assert.equal(verticalRT.x + verticalRT.width / 2, 120);
  assert.equal(verticalRT.y + verticalRT.height / 2, 120);
  assert.equal(getWidgetValveSize(verticalRT), "md");
  assert.equal(getWidgetDefaultPortT(verticalRT, "top"), 1 - rtSym.pinchY);
  assert.equal(getWidgetDefaultPortT(verticalRT, "left"), 0.5);

  // Preset sizing scales proportionally while keeping center fixed.
  const lgDiaphragm = applyWidgetPropertyPatch([diaphragm], new Set(["dv-1"]), {
    size: "lg",
    label: "DV-201",
    labelPosition: "top",
    fillColor: "#112233",
    borderRadius: 8,
  })[0];
  assert.deepEqual(
    { width: lgDiaphragm.width, height: lgDiaphragm.height },
    getValveDimensions("diaphragm-valve", "lg", "horizontal"),
  );
  assert.equal(lgDiaphragm.x + lgDiaphragm.width / 2, 220);
  assert.equal(lgDiaphragm.y + lgDiaphragm.height / 2, 120);
  assert.equal(lgDiaphragm.borderRadius, undefined);
  assert.equal(getWidgetValveSize(lgDiaphragm), "lg");
  assert.equal(layoutBoxLabelBadge(lgDiaphragm)?.text, "DV-201");

  // Round-trip parsing preserves both bowtie valve assets and strips borderRadius.
  assert.deepEqual(
    parseSchematicWidgets([{ ...verticalRT, borderRadius: 6 }, { ...lgDiaphragm, borderRadius: 6 }]),
    [verticalRT, lgDiaphragm],
  );

  // Angle valve creation, 4-way rotation with dimension swap on 90/270, sizing, ports, and parsing.
  const angleSym = getSymbolById("angle-valve");
  const checkSym = getSymbolById("check-valve");
  assert.ok(angleSym && checkSym);
  const angle = createWidgetFromAsset("angle-valve", { x: 120, y: 120 }, () => "av-1");
  assert.deepEqual(angle, {
    id: "av-1",
    kind: "asset",
    asset: "angle-valve",
    x: 105,
    y: 99,
    width: 30,
    height: 42,
  });
  assert.equal(isAspectLockedWidget(angle), true);
  assert.equal(getWidgetValveRotation(angle), 0);
  assert.equal(getWidgetValveSize(angle), "md");
  assert.equal(getWidgetBorderWidth(angle), SCHEMATIC_STYLE.valveStrokeWidth);
  assert.equal(getWidgetPortRadius(angle), 0);
  assert.equal(getWidgetDefaultPortT(angle, "bottom"), angleSym.pinchX);
  assert.equal(getWidgetDefaultPortT(angle, "right"), angleSym.pinchY);

  const rot90 = applyWidgetPropertyPatch([angle], new Set(["av-1"]), { rotation: 90 })[0];
  assert.equal(rot90.rotation, 90);
  assert.equal(rot90.width, 42);
  assert.equal(rot90.height, 30);
  assert.equal(rot90.x + rot90.width / 2, 120);
  assert.equal(rot90.y + rot90.height / 2, 120);
  assert.equal(getWidgetValveSize(rot90), "md");
  assert.equal(getWidgetDefaultPortT(rot90, "bottom"), 1 - angleSym.pinchY);
  assert.equal(getWidgetDefaultPortT(rot90, "left"), angleSym.pinchX);

  const rot180 = applyWidgetPropertyPatch([rot90], new Set(["av-1"]), { rotation: 180 })[0];
  assert.equal(rot180.rotation, 180);
  assert.equal(rot180.width, 30);
  assert.equal(rot180.height, 42);
  assert.equal(getWidgetDefaultPortT(rot180, "top"), 1 - angleSym.pinchX);
  assert.equal(getWidgetDefaultPortT(rot180, "left"), 1 - angleSym.pinchY);

  const rot270Lg = applyWidgetPropertyPatch([rot180], new Set(["av-1"]), { rotation: 270, size: "lg" })[0];
  assert.deepEqual(
    { width: rot270Lg.width, height: rot270Lg.height },
    getValveDimensions("angle-valve", "lg", "horizontal", 270),
  );
  assert.equal(getWidgetValveSize(rot270Lg), "lg");
  assert.equal(getWidgetDefaultPortT(rot270Lg, "top"), angleSym.pinchY);
  assert.equal(getWidgetDefaultPortT(rot270Lg, "right"), 1 - angleSym.pinchX);

  assert.deepEqual(
    parseSchematicWidgets([
      { ...rot270Lg, orientation: "vertical", borderRadius: 4 },
      { ...angle, id: "av-bad-rot", rotation: "diagonal" },
      { ...angle, id: "av-neg-rot", rotation: -90 },
      { ...angle, id: "av-diag-rot", rotation: 45 },
    ]),
    [
      rot270Lg,
      { ...angle, id: "av-bad-rot" },
      { ...angle, id: "av-neg-rot", rotation: 270 },
      { ...angle, id: "av-diag-rot", rotation: 45 },
    ],
  );

  // Arbitrary rotation & +/-90° rotationDelta work on any symbol (including axis valves) and keep preset sizing intact.
  assert.equal(normalizeRotation(-90), 270);
  assert.equal(normalizeRotation(360), 0);
  assert.equal(normalizeRotation(45), 45);
  assert.equal(normalizeRotation(Number.NaN), null);

  const rt180 = applyWidgetPropertyPatch([roundTop], new Set(["rtv-1"]), { rotation: 180 })[0];
  assert.equal(rt180.rotation, 180);
  assert.equal(rt180.orientation, undefined);
  assert.deepEqual({ w: rt180.width, h: rt180.height }, { w: 40, h: 32 });
  assert.equal(getWidgetDefaultPortT(rt180, "left"), 1 - rtSym.pinchY);

  const rt270 = applyWidgetPropertyPatch([rt180], new Set(["rtv-1"]), { rotationDelta: 90 })[0];
  assert.equal(rt270.rotation, 270);
  assert.deepEqual({ w: rt270.width, h: rt270.height }, { w: 32, h: 40 });
  assert.equal(getWidgetValveSize(rt270), "md");

  const rt45 = applyWidgetPropertyPatch([roundTop], new Set(["rtv-1"]), { rotation: 45 })[0];
  assert.equal(rt45.rotation, 45);
  assert.equal(getWidgetValveSize(rt45), "md");
  assert.equal(getWidgetDefaultPortT(rt45, "left"), 0.5);
  const rtBackTo0 = applyWidgetPropertyPatch([rt45], new Set(["rtv-1"]), { rotation: 0 })[0];
  assert.equal(rtBackTo0.rotation, undefined);
  assert.deepEqual({ w: rtBackTo0.width, h: rtBackTo0.height }, { w: 40, h: 32 });

  // Check valve (4-way rotation + body-centered flow ports), curved-flow, and diamond-filter.
  const check = createWidgetFromAsset("check-valve", { x: 100, y: 100 }, () => "cv-1");
  const curved = createWidgetFromAsset("curved-flow", { x: 200, y: 100 }, () => "cf-1");
  const filter = createWidgetFromAsset("diamond-filter", { x: 300, y: 100 }, () => "df-1");

  assert.deepEqual({ w: check.width, h: check.height }, { w: 30, h: 32 });
  assert.deepEqual({ w: curved.width, h: curved.height }, { w: 40, h: 24 });
  assert.deepEqual({ w: filter.width, h: filter.height }, { w: 40, h: 40 });
  assert.equal(getWidgetBorderWidth(check), SCHEMATIC_STYLE.valveStrokeWidth);
  assert.equal(getWidgetDefaultPortT(check, "top"), checkSym.pinchX);
  assert.equal(getWidgetDefaultPortT(check, "bottom"), checkSym.pinchX);

  const checkRight = applyWidgetPropertyPatch([check], new Set(["cv-1"]), { rotation: 90, size: "lg" })[0];
  assert.equal(checkRight.rotation, 90);
  assert.deepEqual({ width: checkRight.width, height: checkRight.height }, getValveDimensions("check-valve", "lg", "horizontal", 90));
  assert.equal(getWidgetDefaultPortT(checkRight, "left"), checkSym.pinchX);
  assert.equal(getWidgetDefaultPortT(checkRight, "right"), checkSym.pinchX);

  const curvedVert = applyWidgetPropertyPatch([curved], new Set(["cf-1"]), { orientation: "vertical" })[0];
  assert.deepEqual({ w: curvedVert.width, h: curvedVert.height }, { w: 24, h: 40 });
  assert.equal(getWidgetValveSize(curvedVert), "md");

  const filterSm = applyWidgetPropertyPatch([filter], new Set(["df-1"]), { orientation: "vertical", size: "sm" })[0];
  assert.deepEqual({ w: filterSm.width, h: filterSm.height }, { w: 32, h: 32 });
  assert.equal(getWidgetValveSize(filterSm), "sm");

  // Bracketed diaphragm valve behaves as a standard non-interactive axis valve with pinch-aligned ports.
  const bracket = createWidgetFromAsset("diaphragm-valve-bracket", { x: 120, y: 120 }, () => "dvb-1");
  const bracketSym = getSymbolById("diaphragm-valve-bracket");
  assert.ok(bracketSym);
  assert.deepEqual({ w: bracket.width, h: bracket.height }, { w: 40, h: 50 });
  assert.equal(isInteractiveValveWidget(bracket), false);
  assert.equal(toggleWidgetValveState([bracket], "dvb-1")[0], bracket);
  assert.equal(getWidgetDefaultPortT(bracket, "left"), bracketSym.pinchY);
  assert.deepEqual(parseSchematicWidgets([{ ...bracket, valveState: "closed" }]), [bracket]);

  assert.deepEqual(
    parseSchematicWidgets([
      { ...checkRight, orientation: "vertical", borderRadius: 4 },
      { ...curvedVert, borderRadius: 4 },
      { ...filterSm, borderRadius: 4 },
    ]),
    [checkRight, curvedVert, filterSm],
  );
});

test("dynamic SVG symbol import, export, custom widget embedding, and override/reset", () => {
  const customSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><title>Burst Disk</title><g transform="translate(32 32)" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="-15" y="-12" width="30" height="24" /><line x1="-15" y1="-12" x2="15" y2="12" /></g></svg>`;
  const parsed = parseSvgSymbol(customSvg);
  assert.ok(parsed);
  assert.equal(parsed.title, "Burst Disk");
  assert.deepEqual(parsed.bounds, { minX: 17, minY: 20, maxX: 47, maxY: 44 });
  assert.equal(parsed.shapes.length, 2);

  const def = createSymbolFromSvg(customSvg, { folder: "Safety" });
  assert.ok(def);
  assert.equal(def.id, "burst-disk");
  assert.equal(def.name, "Burst Disk");
  assert.equal(def.folder, "Safety");

  // JSON export & re-import round-trip.
  const exported = exportSymbolsToJson([def]);
  assert.deepEqual(parseSymbolCatalogJson(JSON.parse(exported)), [def]);

  // Registering custom symbol makes it discoverable, creatable, self-contained on widgets, and removable.
  try {
    upsertCustomSymbols([def]);
    assert.equal(filterAssetFolders("burst")[0]?.items[0]?.id, "burst-disk");
    const widget = createWidgetFromAsset("burst-disk", { x: 100, y: 100 }, () => "bd-1");
    assert.equal(widget.kind, "asset");
    assert.equal(widget.asset, "burst-disk");
    assert.equal(widget.width, 30);
    assert.equal(widget.height, 24);
    assert.deepEqual(widget.symbol, def);

    // Even after removing from local registry, embedded symbol keeps widget valid & resolvable on server/other clients.
    assert.equal(removeCustomSymbol("burst-disk"), true);
    assert.equal(getSymbolById("burst-disk"), undefined);
    const reparsed = parseSchematicWidgets([widget]);
    assert.deepEqual(reparsed, [widget]);
    assert.equal(resolveWidgetSymbol(reparsed[0])?.name, "Burst Disk");
  } finally {
    resetCustomSymbols();
  }
});

test("label component creation, chevron direction sizing, property patching, parsing, and paste", () => {
  const label = createWidgetFromAsset("label", { x: 100, y: 100 }, () => "lbl-1");
  const compactH = getCardMetrics("md").compactMinHeight;
  assert.equal(label.kind, "label");
  assert.equal(getWidgetLabel(label), "Label");
  assert.equal(getWidgetLabelDirection(label), "center");
  assert.equal(getWidgetValueSize(label), "md");
  assert.equal(measureWidgetRect(label).height, compactH);

  const rightLabel = applyWidgetPropertyPatch([label], new Set(["lbl-1"]), {
    label: "ATMOSPHERE",
    direction: "right",
    size: "lg",
    fillColor: "#141414",
    strokeColor: "#00ff88",
    borderWidth: 1.5,
  })[0];
  const centerAtmo = measureLabelSize({ text: "ATMOSPHERE", direction: "center", size: "lg" });
  const rightAtmo = measureWidgetRect(rightLabel);
  assert.ok(rightAtmo.width > centerAtmo.width);
  assert.equal(rightAtmo.height, centerAtmo.height);

  const rightInsets = getLabelHorizontalInsets(rightAtmo.width, rightAtmo.height, "right", 12);
  const leftInsets = getLabelHorizontalInsets(rightAtmo.width, rightAtmo.height, "left", 12);
  assert.equal(rightInsets.left, leftInsets.right);
  assert.equal(rightInsets.right, leftInsets.left);
  assert.ok(getChevronDepth(40, 200) <= 40 * 0.35 + 1e-9);

  const reset = applyWidgetPropertyPatch([rightLabel], new Set(["lbl-1"]), { label: "", direction: "center", size: "md" })[0];
  assert.equal(reset.label, "");
  assert.equal(reset.direction, undefined);
  assert.equal(reset.size, undefined);

  assert.deepEqual(
    parseSchematicWidgets([{ id: "lbl-bad", kind: "label", x: 0, y: 0, direction: "diagonal", size: "huge", label: "OK" }]),
    [{ id: "lbl-bad", kind: "label", x: 0, y: 0, label: "OK" }],
  );

  const pasted = cloneWidgetsForPaste([rightLabel], { x: 20, y: 10 }, () => "lbl-copy");
  assert.equal(pasted[0].id, "lbl-copy");
  assert.equal(pasted[0].direction, "right");
});

test("toggle component creation, custom labels, compact chip mode, view switching, parsing, and paste", () => {
  const toggle = createWidgetFromAsset("toggle", { x: 200, y: 120 }, () => "tgl-1");
  assert.equal(toggle.kind, "toggle");
  assert.equal(isToggleWidget(toggle), true);
  assert.equal(getWidgetLabel(toggle), "Toggle");
  assert.equal(getWidgetShowLabel(toggle), true);
  assert.equal(getWidgetToggleLeft(toggle), "ENABLED");
  assert.equal(getWidgetToggleRight(toggle), "DISABLED");
  assert.equal(getWidgetToggleValue(toggle), "right");
  assert.equal(getWidgetValueSize(toggle), "md");

  // Switching to custom RUN / HOLD labels, toggling left, and hiding header shrinks to compact chip.
  const custom = applyWidgetPropertyPatch([toggle], new Set(["tgl-1"]), {
    label: "eco_bypass_system",
    toggleLeftLabel: "RUN",
    toggleRightLabel: "HOLD",
    toggleValue: "left",
    size: "lg",
  })[0];
  assert.equal(custom.label, "eco_bypass_system");
  assert.equal(custom.leftLabel, "RUN");
  assert.equal(custom.rightLabel, "HOLD");
  assert.equal(custom.value, "left");
  assert.equal(custom.size, "lg");
  assert.deepEqual(
    { width: measureWidgetRect(custom).width, height: measureWidgetRect(custom).height },
    measureToggleSize({ label: "eco_bypass_system", leftLabel: "RUN", rightLabel: "HOLD", size: "lg" }),
  );

  const chip = applyWidgetPropertyPatch([custom], new Set(["tgl-1"]), { showLabel: false })[0];
  assert.equal(chip.showLabel, false);
  assert.ok(measureWidgetRect(chip).height < measureWidgetRect(custom).height);

  // Hit-testing strictly targets the left/right pills and ignores the label header and outer padding.
  const tRect = measureWidgetRect(custom);
  assert.equal(hitTestToggleButton(tRect, { x: tRect.x + 20, y: tRect.y + 8 }, { showLabel: true, size: custom.size }), null);
  assert.equal(hitTestToggleButton(tRect, { x: tRect.x + 2, y: tRect.y + tRect.height - 10 }, { showLabel: true, size: custom.size }), null);
  assert.equal(hitTestToggleButton(tRect, { x: tRect.x + tRect.width * 0.25, y: tRect.y + tRect.height - 14 }, { showLabel: true, size: custom.size }), "left");
  assert.equal(hitTestToggleButton(tRect, { x: tRect.x + tRect.width * 0.75, y: tRect.y + tRect.height - 14 }, { showLabel: true, size: custom.size }), "right");

  // View-mode side selection updates value cleanly.
  const switched = setWidgetToggleValue([custom], "tgl-1", "right")[0];
  assert.equal(switched.value, undefined);
  assert.equal(getWidgetToggleValue(switched), "right");

  // Round-trip parsing preserves custom toggle fields and drops invalid values.
  assert.deepEqual(
    parseSchematicWidgets([
      { ...chip, extra: true },
      { id: "tgl-bad", kind: "toggle", x: 0, y: 0, value: "middle", size: "huge", leftLabel: "ENABLED", rightLabel: "DISABLED" },
    ]),
    [chip, { id: "tgl-bad", kind: "toggle", x: 0, y: 0 }],
  );

  const pasted = cloneWidgetsForPaste([custom], { x: 10, y: 20 }, () => "tgl-copy");
  assert.equal(pasted[0].id, "tgl-copy");
  assert.equal(pasted[0].leftLabel, "RUN");
  assert.equal(pasted[0].rightLabel, "HOLD");
  assert.equal(pasted[0].value, "left");
});

test("sequence component creation, transport button hit-testing, state transitions, parsing, and paste", () => {
  const seq = createWidgetFromAsset("sequence", { x: 200, y: 120 }, () => "seq-1");
  assert.equal(seq.kind, "sequence");
  assert.equal(isSequenceWidget(seq), true);
  assert.equal(getWidgetLabel(seq), "SEQUENCE");
  assert.equal(getWidgetSequenceSubtitle(seq), "system");
  assert.equal(getWidgetSequenceState(seq), "stopped");
  assert.equal(getWidgetShowLabel(seq), true);

  const configured = applyWidgetPropertyPatch([seq], new Set(["seq-1"]), {
    label: "THROTTLE PROFILE SEQUENCE",
    sequenceSubtitle: "turbine",
    sequenceState: "running",
    size: "lg",
  })[0];
  assert.equal(configured.label, "THROTTLE PROFILE SEQUENCE");
  assert.equal(configured.subtitle, "turbine");
  assert.equal(configured.state, "running");
  assert.equal(configured.size, "lg");
  assert.deepEqual(
    { width: measureWidgetRect(configured).width, height: measureWidgetRect(configured).height },
    measureSequenceSize({ label: "THROTTLE PROFILE SEQUENCE", subtitle: "turbine", size: "lg" }),
  );

  // Hit-testing transport buttons maps left/mid/right buttons to paused/running/stopped and ignores text area.
  const rect = measureWidgetRect(configured);
  assert.equal(hitTestSequenceButton(rect, { x: rect.x + 20, y: rect.y + rect.height / 2 }, configured.size), null);
  assert.equal(hitTestSequenceButton(rect, { x: rect.x + rect.width - 20, y: rect.y + rect.height / 2 }, configured.size), "stopped");

  const paused = setWidgetSequenceState([configured], "seq-1", "paused")[0];
  assert.equal(getWidgetSequenceState(paused), "paused");
  const stopped = setWidgetSequenceState([paused], "seq-1", "stopped")[0];
  assert.equal(stopped.state, undefined);
  assert.equal(getWidgetSequenceState(stopped), "stopped");

  const compact = applyWidgetPropertyPatch([configured], new Set(["seq-1"]), { showLabel: false })[0];
  assert.equal(compact.showLabel, false);
  assert.ok(measureWidgetRect(compact).height < measureWidgetRect(configured).height);

  assert.deepEqual(
    parseSchematicWidgets([
      { ...compact, extra: true },
      { id: "seq-bad", kind: "sequence", x: 0, y: 0, state: "flying", size: "huge", label: "SEQUENCE", subtitle: "system" },
    ]),
    [compact, { id: "seq-bad", kind: "sequence", x: 0, y: 0 }],
  );

  const pasted = cloneWidgetsForPaste([configured], { x: 10, y: 20 }, () => "seq-copy");
  assert.equal(pasted[0].id, "seq-copy");
  assert.equal(pasted[0].subtitle, "turbine");
  assert.equal(pasted[0].state, "running");
});

test("z-order operations, clipboard snapshots, and paste-at-cursor", () => {
  const items = [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }];
  assert.deepEqual(reorderItems(items, new Set(["a", "c"]), "front").map((i) => i.id), ["b", "d", "a", "c"]);
  assert.equal(reorderItems(items, new Set(["c", "d"]), "front"), items);
  assert.deepEqual(reorderItems(items, new Set(["b", "d"]), "back").map((i) => i.id), ["b", "d", "a", "c"]);
  assert.equal(reorderItems(items, new Set(["a", "b"]), "back"), items);
  assert.deepEqual(reorderItems(items, new Set(["a", "c"]), "forward").map((i) => i.id), ["b", "a", "d", "c"]);
  assert.equal(reorderItems(items, new Set(["c", "d"]), "forward"), items);
  assert.deepEqual(reorderItems(items, new Set(["b", "d"]), "backward").map((i) => i.id), ["b", "a", "d", "c"]);
  assert.equal(reorderItems(items, new Set(["a", "b"]), "backward"), items);
  assert.deepEqual(getZOrderAvailability(items, new Set(["a", "b"])), { canBringForward: true, canSendBackward: false });
  assert.deepEqual(getZOrderAvailability(items, new Set(["b"])), { canBringForward: true, canSendBackward: true });

  const box = createWidgetFromAsset("box", { x: 60, y: 80 }, () => "b1");
  const card = { id: "c1", channel: "ch1", title: "Temp", x: 200, y: 40, width: 100, height: 56 };
  const copied = createClipboardSnapshot([box, card], new Set(["b1", "c1"]));
  assert.ok(copied && !copied.fromCut && copied.widgets.length === 2);

  const fixedMeasure = (w) => ({ x: w.x, y: w.y, width: w.width ?? 100, height: w.height ?? 56 });
  let seq = 0;
  const pastedAt = cloneWidgetsForPasteAt(copied.widgets, { x: 500, y: 400 }, fixedMeasure, [box, card], () => `p-${++seq}`);
  assert.deepEqual(
    pastedAt.map((w) => ({ id: w.id, x: w.x, y: w.y })),
    [{ id: "p-1", x: 350, y: 320 }, { id: "p-2", x: 550, y: 360 }],
  );

  const pastedSameSpot = cloneWidgetsForPasteAt([box], { x: 60, y: 80 }, fixedMeasure, [box], () => "p-dup");
  assert.deepEqual({ x: pastedSameSpot[0].x, y: pastedSameSpot[0].y }, { x: 20, y: 20 });

  const pastedAfterCut = cloneWidgetsForPasteAt([box], { x: 60, y: 80 }, fixedMeasure, [], () => "p-back");
  assert.deepEqual({ x: pastedAfterCut[0].x, y: pastedAfterCut[0].y }, { x: 0, y: 0 });
});

test("connection parsing, patching, reversing, badge sizing, pruning, and clipboard copy/paste", () => {
  const boxA = createWidgetFromAsset("box", { x: 60, y: 80 }, () => "a");
  const boxB = createWidgetFromAsset("box", { x: 360, y: 80 }, () => "b");
  const widgets = [boxA, boxB];

  const parsed = parseSchematicConnections(
    [
      {
        id: "c1",
        from: { widgetId: "a", side: "right" },
        to: { widgetId: "b", side: "left" },
        lineStyle: "dashed",
        arrow: "end",
        strokeColor: "#0F8",
        strokeWidth: 4,
        label: "LOX",
        extra: "ignored",
      },
      { id: "c1", from: { widgetId: "a", side: "top" }, to: { widgetId: "b", side: "top" } },
      { id: "c-self", from: { widgetId: "a", side: "left" }, to: { widgetId: "a", side: "left" } },
      { id: "c-orphan", from: { widgetId: "a", side: "left" }, to: { widgetId: "missing", side: "left" } },
      { id: "c-bad-side", from: { widgetId: "a", side: "diag" }, to: { widgetId: "b", side: "left" } },
      { id: "c2", from: { widgetId: "a", side: "bottom" }, to: { widgetId: "b", side: "bottom" }, lineStyle: "solid", arrow: "none", strokeColor: "#ffffff", strokeWidth: 1.5 },
    ],
    widgets,
  );
  assert.deepEqual(parsed, [
    { id: "c1", from: { widgetId: "a", side: "right" }, to: { widgetId: "b", side: "left" }, lineStyle: "dashed", arrow: "end", strokeColor: "#00ff88", strokeWidth: 4, label: "LOX" },
    { id: "c2", from: { widgetId: "a", side: "bottom" }, to: { widgetId: "b", side: "bottom" } },
  ]);

  assert.equal(clampConnectionWidth(0), LIMITS.connectionWidth[0]);
  assert.equal(clampConnectionWidth(99), LIMITS.connectionWidth[1]);
  assert.equal(getConnectionLineStyle(parsed[1]), "solid");
  assert.equal(getConnectionArrow(parsed[1]), "none");
  assert.equal(getConnectionStrokeColor(parsed[1]), SCHEMATIC_STYLE.connectionStroke);
  assert.equal(getConnectionStrokeWidth(parsed[1]), 1.5);
  assert.equal(getConnectionLabel(parsed[0]), "LOX");
  assert.equal(getConnectionShowLabel(parsed[0]), true);
  assert.equal(getConnectionLabelSize(parsed[0]), SCHEMATIC_STYLE.connectionLabelFontSize);

  const patched = applyConnectionPropertyPatch(parsed, new Set(["c2"]), {
    label: "N2 Purge",
    showLabel: false,
    labelSize: 24,
    lineStyle: "dashed",
    arrow: "both",
    strokeColor: "#325DCD",
    strokeWidth: 3.5,
  });
  assert.equal(patched[1].labelSize, 24);
  assert.equal(layoutConnectionLabelBadge(patched[1], [{ x: 0, y: 0 }, { x: 100, y: 0 }]), null);

  const reset = applyConnectionPropertyPatch(patched, new Set(["c2"]), {
    label: "",
    showLabel: true,
    labelSize: SCHEMATIC_STYLE.connectionLabelFontSize,
    lineStyle: "solid",
    arrow: "none",
    strokeColor: "#ffffff",
    strokeWidth: 1.5,
  });
  assert.deepEqual(reset[1], parsed[1]);

  const reversed = reverseConnections(parsed, new Set(["c1"]));
  assert.deepEqual(reversed[0].from, parsed[0].to);
  assert.deepEqual(reversed[0].to, parsed[0].from);

  assert.deepEqual(pruneOrphanConnections(parsed, [boxA]), []);

  const clip = createClipboardSnapshot(widgets, new Set(["a", "b"]), { connections: parsed });
  let wSeq = 0;
  let cSeq = 0;
  const pastedW = cloneWidgetsForPaste(clip.widgets, { x: 20, y: 20 }, () => `pw-${++wSeq}`);
  const pastedC = cloneConnectionsForPaste(clip.connections, clip.widgets, pastedW, () => `pc-${++cSeq}`);
  assert.deepEqual(
    pastedC.map((c) => ({ id: c.id, from: c.from, to: c.to })),
    [
      { id: "pc-1", from: { widgetId: "pw-1", side: "right" }, to: { widgetId: "pw-2", side: "left" } },
      { id: "pc-2", from: { widgetId: "pw-1", side: "bottom" }, to: { widgetId: "pw-2", side: "bottom" } },
    ],
  );
});
