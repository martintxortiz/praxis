import { contrastOf } from "../../../lib/color.ts";
import { isFiniteNumber, roundTo } from "../../../lib/values.ts";
import { color, flag, number, point, text, type Field } from "../model/fields.ts";
import { LENGTH, OUTWARD, SIDES, axisOfDirection, centerOf, samePoint, type Point, type Rect, type Side, type Size } from "../model/geometry.ts";
import { STEP, toStep } from "../model/steps.ts";
import { COLORS, LIMITS, SIZES, SIZE_LENGTH, STATE_COLORS, canvasColors, isLine, lineOn, type SizePreset } from "../model/style.ts";
import { symbolLibrary } from "../symbols/library.ts";
import { REFERENCE_SIZE, readSymbol, stepFrame, type SchematicSymbol } from "../symbols/symbol.ts";
import type { Matrix, SvgDrawing, SvgShape } from "../symbols/svg.ts";
import { cardFill, isPicked } from "./card.ts";
import { commandFields, reportedState, toggleRequest } from "./command.ts";
import { defineWidget } from "./definition.ts";
import { labelFields, outsideLabel } from "./outside-label.ts";
import { activeRule, rulesField } from "./rules.ts";

const MIN_SIDE = LIMITS.widgetSize[0];

const PRESET_LENGTH: Record<SizePreset, number> = { xs: 24, sm: 32, md: 40, lg: 56, xl: 72 };

const rotationField: Field<number> = {
  fallback: 0,
  read: (raw) => (isFiniteNumber(raw) ? ((Math.round(raw) % 360) + 360) % 360 : undefined),
};
const optionalStrokeWidth: Field<number | null> = { fallback: null, read: number(0, LIMITS.strokeWidth, 2).read };
const embeddedSymbol: Field<SchematicSymbol | null> = { fallback: null, read: (raw) => readSymbol(raw) ?? undefined };

export const symbolWidget = defineWidget({
  kind: "symbol",
  name: "Symbol",
  folder: "Symbols",
  fields: {
    ...labelFields,
    showLabel: flag(true),
    symbolId: text(),
    embedded: embeddedSymbol,
    width: number(40, LIMITS.widgetSize),
    height: number(40, LIMITS.widgetSize),
    // Symbols that were saved before the grid have none, and keep the frame they had.
    flow: point(6),
    rotation: rotationField,
    mirror: flag(false),
    ...commandFields,
    fillColor: color(null),
    strokeColor: color(COLORS.line),
    strokeWidth: optionalStrokeWidth,
    ...rulesField,
  },
  locksAspect: true,

  isUsable: (w) => symbolOf(w) !== undefined,
  contentSize: ({ width, height }) => ({ width, height }),
  minSize: () => ({ width: MIN_SIDE, height: MIN_SIDE }),

  afterEdit(before, after, patch) {
    const symbol = symbolOf(after);
    if (!symbol) return {};
    const chosen = SIZES.find((size) => size === patch.size);
    const preset = chosen ?? (before.rotation !== after.rotation ? symbolPreset(before) : null);
    const isUpright = before.rotation % 90 === 0 && after.rotation % 90 === 0;
    const isQuarterTurn = isUpright && (after.rotation - before.rotation) % 180 !== 0;
    // A symbol takes its frame on the grid as soon as its size is chosen.
    const frame = preset ? symbolFrame(symbol, preset, after.rotation, chosen !== undefined || after.flow !== null) : null;
    const { width, height, flow } = frame ?? { ...(isQuarterTurn ? { width: after.height, height: after.width } : after), flow: after.flow };
    const next = { ...after, width, height, flow };
    const isAutomatic = patch.strokeWidth !== undefined && after.strokeWidth === defaultStrokeWidth(next, symbol);
    const strokeWidth = isAutomatic ? null : after.strokeWidth;
    const isReshaped = width !== before.width || height !== before.height || after.rotation !== before.rotation || after.mirror !== before.mirror;
    if (!isReshaped) return { strokeWidth, flow };
    // The crossing of the pipes stays in place, so that the pipes stay straight.
    const crossing = isUpright ? crossingOf : () => ({ x: 0.5, y: 0.5 });
    const from = crossing(before),
      to = crossing(next);
    return {
      strokeWidth,
      flow,
      width,
      height,
      x: Math.round(before.x + before.width * from.x - width * to.x),
      y: Math.round(before.y + before.height * from.y - height * to.y),
    };
  },

  fitToSteps(w, { width, height }) {
    const symbol = symbolOf(w);
    if (!symbol) return { width, height };
    const natural = rotatedSize(stepFrame(symbol, REFERENCE_SIZE), w.rotation);
    const length = (Math.max(width, height) * REFERENCE_SIZE) / Math.max(natural.width, natural.height);
    return rotatedFrame(stepFrame(symbol, Math.max(STEP, toStep(length, STEP))), w.rotation);
  },

  portRadius: (w) => (symbolOf(w)?.circularPorts ? Infinity : 0),

  portPosition: (w, side) => (OUTWARD[side].x !== 0 ? crossingOf(w).y : crossingOf(w).x),
  // The frame of a symbol on the grid may be larger than its drawing. The pipes go on until the drawing.
  portInset(w, side) {
    const symbol = symbolOf(w);
    if (!symbol || !w.flow || w.rotation % 90 !== 0) return 0;
    const out = ownDirection(w, side);
    const axis = axisOfDirection(out);
    const isEnd = out[axis] > 0;
    const strokeWidth = symbolStrokeWidth(w);
    const { bounds } = symbol.drawing;
    const { scale, pivot } = fitSymbol(symbol, w, w.rotation, strokeWidth, w.flow);
    const room = rotatedSize(w, w.rotation)[LENGTH[axis]] * (isEnd ? 1 - w.flow[axis] : w.flow[axis]);
    const reach = isEnd ? bounds[axis] + bounds[LENGTH[axis]] - pivot[axis] : pivot[axis] - bounds[axis];
    return Math.max(0, room - reach * scale - strokeWidth / 2);
  },
  pipeSides(w) {
    const alignment = w.rotation % 90 === 0 ? symbolOf(w)?.alignment : undefined;
    const own: readonly Side[] | null = alignment === "axis" ? ["left", "right"] : alignment === "corner" ? ["right", "bottom"] : null;
    return own ? SIDES.filter((side) => own.some((other) => samePoint(OUTWARD[other], ownDirection(w, side)))) : SIDES;
  },

  controls(w, rect) {
    return isValve(w) ? [{ label: "Open", isOn: reportedState(w), rect, send: toggleRequest(w) }] : [];
  },

  draw(painter, w, rect) {
    const symbol = symbolOf(w);
    if (!symbol) return;
    const isOpen = isValve(w) ? reportedState(w) : undefined;
    const rule = activeRule(w);
    // A symbol without closed shapes has no area for the color of a state, so a rule fills the space behind its lines.
    const fillColor = symbol.drawing.shapes.some(isOutline) ? w.fillColor : (rule?.fillColor ?? w.fillColor);
    drawSymbol(painter.ctx, symbol, rect, {
      rotation: w.rotation + (isOpen === false ? 90 : 0),
      mirror: w.mirror,
      fillColor: fillColor && cardFill(fillColor),
      strokeColor: strokeOnFill(rule?.strokeColor ?? w.strokeColor, fillColor),
      strokeWidth: symbolStrokeWidth(w),
      flow: w.flow ?? symbol.flow,
      stateColor: rule?.fillColor ?? (isOpen === undefined ? null : isOpen ? STATE_COLORS.on : STATE_COLORS.off),
    });
  },
  outsideLabel,
});

// The default line is dark in the light theme. On a dark fill that was picked, it keeps its white.
function strokeOnFill(strokeColor: string, fillColor: string | null): string {
  const isHidden = fillColor !== null && isPicked(fillColor) && contrastOf(canvasColors().line, fillColor) < 3;
  return isHidden && isLine(strokeColor) ? COLORS.line : lineOn(strokeColor);
}

interface SymbolSource {
  readonly symbolId: string;
  readonly embedded: SchematicSymbol | null;
}

interface SymbolShape extends SymbolSource, Size {
  readonly rotation: number;
  readonly flow: Point | null;
}

export const symbolOf = (w: SymbolSource) => w.embedded ?? symbolLibrary.get(w.symbolId);
export const isValve = (w: SymbolSource) => symbolOf(w)?.interactiveState === "valve";

// The direction of a side before the symbol was mirrored and turned.
function ownDirection(w: { readonly rotation: number; readonly mirror: boolean }, side: Side): Point {
  let { x, y } = OUTWARD[side];
  for (let angle = 0; angle < w.rotation; angle += 90) [x, y] = [y, 0 - x];
  return { x: w.mirror ? 0 - x : x, y };
}

// Where the pipes cross in the turned symbol, as a fraction of its size.
function crossingOf(w: SymbolShape & { readonly mirror: boolean }): Point {
  const flow = w.flow ?? symbolOf(w)?.flow;
  if (!flow || w.rotation % 90 !== 0) return { x: 0.5, y: 0.5 };
  let { x, y } = flow;
  if (w.mirror) x = 1 - x;
  for (let angle = 0; angle < w.rotation; angle += 90) [x, y] = [1 - y, x];
  return { x, y };
}

export function symbolPreset(w: SymbolShape): SizePreset | null {
  const symbol = symbolOf(w);
  if (!symbol) return null;
  return (
    SIZES.find((preset) => {
      const size = symbolFrame(symbol, preset, w.rotation, w.flow !== null);
      return size.width === w.width && size.height === w.height;
    }) ?? null
  );
}

export function symbolStrokeWidth(w: SymbolShape & { readonly strokeWidth: number | null }): number {
  const symbol = symbolOf(w);
  return w.strokeWidth ?? (symbol ? defaultStrokeWidth(w, symbol) : 0);
}

const roundToEven = (length: number) => Math.max(MIN_SIDE, Math.round(length / 2) * 2);

type Frame = Size & { readonly flow: Point | null };

function rotatedFrame({ width, height, flow }: Frame, rotation: number): Frame {
  const outline = rotatedSize({ width, height }, rotation);
  return { width: roundToEven(outline.width), height: roundToEven(outline.height), flow };
}

function symbolFrame(symbol: SchematicSymbol, preset: SizePreset, rotation: number, isOnGrid: boolean): Frame {
  if (isOnGrid) return rotatedFrame(stepFrame(symbol, SIZE_LENGTH[preset]), rotation);
  const scale = PRESET_LENGTH[preset] / PRESET_LENGTH.md;
  return rotatedFrame({ width: roundToEven(symbol.size.width * scale), height: roundToEven(symbol.size.height * scale), flow: null }, rotation);
}

function defaultStrokeWidth({ width, height, rotation, flow }: Frame & { readonly rotation: number }, symbol: SchematicSymbol) {
  const natural = rotatedSize(flow ? stepFrame(symbol, REFERENCE_SIZE) : symbol.size, rotation);
  return roundTo((symbol.defaultStrokeWidth * Math.max(width, height)) / Math.max(natural.width, natural.height), 2);
}

function rotatedSize({ width, height }: Size, rotation: number): Size {
  if (rotation % 180 === 0) return { width, height };
  if (rotation % 90 === 0) return { width: height, height: width };
  const cos = Math.abs(Math.cos((rotation * Math.PI) / 180)),
    sin = Math.abs(Math.sin((rotation * Math.PI) / 180));
  return { width: width * cos + height * sin, height: width * sin + height * cos };
}

// Separates the lines from the color of the state.
const HALO = "c7";

const pathCache = new WeakMap<SvgShape, Path2D>();
const outlineCache = new WeakMap<SvgDrawing, Path2D>();

function pathOf(shape: SvgShape): Path2D {
  let path = pathCache.get(shape);
  if (!path) pathCache.set(shape, (path = new Path2D(shape.d)));
  return path;
}

const isOutline = (shape: SvgShape) => shape.isClosed && shape.fill === "none";

function outlinePathOf(drawing: SvgDrawing): Path2D {
  let path = outlineCache.get(drawing);
  if (!path) {
    outlineCache.set(drawing, (path = new Path2D()));
    for (const shape of drawing.shapes) if (isOutline(shape)) path.addPath(pathOf(shape), new DOMMatrix([...shape.matrix]));
  }
  return path;
}

const matrixScale = (m: Matrix) => Math.max(1e-6, (Math.hypot(m[0], m[1]) + Math.hypot(m[2], m[3])) / 2);

function drawSymbol(
  ctx: CanvasRenderingContext2D,
  symbol: SchematicSymbol,
  rect: Rect,
  style: {
    rotation: number;
    mirror: boolean;
    fillColor: string | null;
    strokeColor: string;
    strokeWidth: number;
    flow: Point;
    stateColor: string | null;
  },
) {
  const { strokeWidth } = style;
  const { shapes, bounds } = symbol.drawing;
  const { scale, pivot, offset } = fitSymbol(symbol, rect, style.rotation, strokeWidth, style.flow);
  if (!Number.isFinite(scale) || scale <= 0) return;

  const inShape = (shape: SvgShape, draw: (path: Path2D, shapeScale: number) => void) => {
    ctx.save();
    ctx.transform(...shape.matrix);
    draw(pathOf(shape), scale * matrixScale(shape.matrix));
    ctx.restore();
  };

  const center = centerOf(rect);
  ctx.save();
  ctx.translate(center.x, center.y);
  ctx.rotate((style.rotation * Math.PI) / 180);
  if (style.mirror) ctx.scale(-1, 1);
  ctx.translate(offset.x, offset.y);
  ctx.scale(scale, scale);
  ctx.translate(-pivot.x, -pivot.y);

  const outlines = shapes.filter(isOutline);
  if (style.fillColor) {
    ctx.fillStyle = style.fillColor;
    if (outlines.length === 0) ctx.fillRect(bounds.x, bounds.y, bounds.width, bounds.height);
    for (const shape of outlines) inShape(shape, (path) => ctx.fill(path));
  }

  if (style.stateColor && outlines.length > 0) {
    const area = outlinePathOf(symbol.drawing);
    const edge = Math.max(0.5, strokeWidth * 0.35) * 2;
    ctx.save();
    ctx.fillStyle = style.stateColor;
    ctx.fill(area, "evenodd");
    ctx.clip(area, "evenodd");
    ctx.strokeStyle = canvasColors().surface + HALO;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.setLineDash([]);
    if (strokeWidth > 0) {
      ctx.lineWidth = (strokeWidth + edge) / scale;
      ctx.stroke(area);
    }
    for (const shape of shapes) {
      if (shape.fill !== "currentColor") continue;
      inShape(shape, (path, shapeScale) => {
        ctx.lineWidth = edge / shapeScale;
        ctx.stroke(path);
      });
    }
    ctx.restore();
  }

  for (const shape of shapes) {
    inShape(shape, (path, shapeScale) => {
      if (shape.fill !== "none") {
        ctx.fillStyle = shape.fill === "currentColor" ? style.strokeColor : shape.fill;
        ctx.fill(path);
      }
      if (shape.stroke !== "none" && strokeWidth > 0) {
        ctx.strokeStyle = shape.stroke === "currentColor" ? style.strokeColor : lineOn(shape.stroke);
        ctx.lineWidth = strokeWidth / shapeScale;
        ctx.lineCap = shape.cap;
        ctx.lineJoin = shape.join;
        ctx.setLineDash([...shape.dash]);
        ctx.stroke(path);
      }
    });
  }
  ctx.restore();
}

function fitSymbol(symbol: SchematicSymbol, rect: Size, rotation: number, strokeWidth: number, flow: Point) {
  const { bounds } = symbol.drawing;
  if (rotation % 90 !== 0) {
    const outline = rotatedSize(bounds, rotation);
    const scale = Math.min(Math.max(0, rect.width - strokeWidth) / outline.width, Math.max(0, rect.height - strokeWidth) / outline.height);
    return { scale, pivot: centerOf(bounds), offset: { x: 0, y: 0 } };
  }

  const { width, height } = rotatedSize(rect, rotation);
  const pivot = symbol.flowOrigin ?? centerOf(bounds);
  const fit = (room: number, length: number) => (length > 1e-6 ? Math.max(0, room - strokeWidth / 2) / length : Infinity);
  return {
    scale: Math.min(
      fit(flow.x * width, pivot.x - bounds.x),
      fit((1 - flow.x) * width, bounds.x + bounds.width - pivot.x),
      fit(flow.y * height, pivot.y - bounds.y),
      fit((1 - flow.y) * height, bounds.y + bounds.height - pivot.y),
    ),
    pivot,
    offset: { x: (flow.x - 0.5) * width, y: (flow.y - 0.5) * height },
  };
}
