import { isFiniteNumber, roundTo } from "../../../lib/values.ts";
import { color, flag, number, text, type Field } from "../model/fields.ts";
import { OUTWARD, centerOf, type Rect, type Size } from "../model/geometry.ts";
import { COLORS, LIMITS, SIZES, type SizePreset } from "../model/style.ts";
import { symbolLibrary } from "../symbols/library.ts";
import { readSymbol, type SchematicSymbol } from "../symbols/symbol.ts";
import type { Matrix, SvgDrawing, SvgShape } from "../symbols/svg.ts";
import { commandFields, reportedState, toggleRequest } from "./command.ts";
import { defineWidget } from "./definition.ts";
import { labelFields, outsideLabel } from "./outside-label.ts";

const VALVE_COLORS = { open: "#4caf50", closed: "#f84d4d" };
const MIN_SIDE = LIMITS.widgetSize[0];

/** Length on the canvas of a symbol whose natural size is 40, for each size preset. */
const PRESET_LENGTH: Record<SizePreset, number> = { xs: 24, sm: 32, md: 40, lg: 56, xl: 72 };

/** Whole degrees from 0 to 359. */
const rotationField: Field<number> = {
  fallback: 0,
  read: (raw) => (isFiniteNumber(raw) ? ((Math.round(raw) % 360) + 360) % 360 : undefined),
};
/** Null means "as thick as the drawing's own lines at this size". */
const optionalStrokeWidth: Field<number | null> = { fallback: null, read: number(0, LIMITS.strokeWidth, 2).read };
/** User-made symbols are stored inside the widget, so a schematic also works in browsers that do not have them. */
const embeddedSymbol: Field<SchematicSymbol | null> = { fallback: null, read: (raw) => readSymbol(raw) ?? undefined };

/** A drawing from the symbol library, such as a valve or an engine. */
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
    rotation: rotationField,
    mirror: flag(false),
    /** Only used by valves, where TRUE means open. */
    ...commandFields,
    fillColor: color(null),
    strokeColor: color(COLORS.line),
    strokeWidth: optionalStrokeWidth,
  },
  locksAspect: true,

  isUsable: (w) => symbolOf(w) !== undefined,
  contentSize: ({ width, height }) => ({ width, height }),
  minSize: () => ({ width: MIN_SIDE, height: MIN_SIDE }),

  /** Keeps the centre in place when a new size preset or rotation changes the outline. */
  afterEdit(before, after, patch) {
    const symbol = symbolOf(after);
    if (!symbol) return {};
    const preset = SIZES.find((size) => size === patch.size) ?? (before.rotation !== after.rotation ? symbolPreset(before) : null);
    const isQuarterTurn = before.rotation % 90 === 0 && after.rotation % 90 === 0 && (after.rotation - before.rotation) % 180 !== 0;
    const { width, height } = preset
      ? symbolSize(symbol, preset, after.rotation)
      : isQuarterTurn
        ? { width: after.height, height: after.width }
        : after;
    const isAutomatic = patch.strokeWidth !== undefined && after.strokeWidth === defaultStrokeWidth({ ...after, width, height }, symbol);
    const strokeWidth = isAutomatic ? null : after.strokeWidth;
    if (width === after.width && height === after.height) return { strokeWidth };
    const center = centerOf(after);
    return { strokeWidth, width, height, x: Math.round(center.x - width / 2), y: Math.round(center.y - height / 2) };
  },

  /** Endless radius means a circle: it is limited to half the widget's size. */
  portRadius: (w) => (symbolOf(w)?.circularPorts ? Infinity : 0),

  portPosition(w, side) {
    const symbol = symbolOf(w);
    if (!symbol || w.rotation % 90 !== 0) return 0.5;
    // Turn the flow point along with the symbol, one quarter at a time.
    let { x, y } = symbol.flow;
    if (w.mirror) x = 1 - x;
    for (let angle = 0; angle < w.rotation; angle += 90) [x, y] = [1 - y, x];
    return OUTWARD[side].x !== 0 ? y : x;
  },

  controls(w, rect) {
    return isValve(w) ? [{ label: "Open", isOn: reportedState(w), rect, send: toggleRequest(w) }] : [];
  },

  draw(painter, w, rect) {
    const symbol = symbolOf(w);
    if (!symbol) return;
    // A valve has no colour while its state is unknown.
    const isOpen = isValve(w) ? reportedState(w) : undefined;
    drawSymbol(painter.ctx, symbol, rect, {
      rotation: w.rotation + (isOpen === false ? 90 : 0),
      mirror: w.mirror,
      fillColor: w.fillColor,
      strokeColor: w.strokeColor,
      strokeWidth: symbolStrokeWidth(w),
      stateColor: isOpen === undefined ? null : isOpen ? VALVE_COLORS.open : VALVE_COLORS.closed,
    });
  },
  outsideLabel,
});

interface SymbolSource {
  readonly symbolId: string;
  readonly embedded: SchematicSymbol | null;
}

interface SymbolShape extends SymbolSource, Size {
  readonly rotation: number;
}

export const symbolOf = (w: SymbolSource) => w.embedded ?? symbolLibrary.get(w.symbolId);
export const isValve = (w: SymbolSource) => symbolOf(w)?.interactiveState === "valve";

/** The size preset matching the widget's current size, or null after resizing by hand. */
export function symbolPreset(w: SymbolShape): SizePreset | null {
  const symbol = symbolOf(w);
  if (!symbol) return null;
  return (
    SIZES.find((preset) => {
      const size = symbolSize(symbol, preset, w.rotation);
      return size.width === w.width && size.height === w.height;
    }) ?? null
  );
}

export function symbolStrokeWidth(w: SymbolShape & { readonly strokeWidth: number | null }): number {
  const symbol = symbolOf(w);
  return w.strokeWidth ?? (symbol ? defaultStrokeWidth(w, symbol) : 0);
}

function symbolSize(symbol: SchematicSymbol, preset: SizePreset, rotation: number): Size {
  const roundToEven = (length: number) => Math.max(MIN_SIDE, Math.round(length / 2) * 2);
  const scale = PRESET_LENGTH[preset] / PRESET_LENGTH.md;
  const outline = rotatedSize({ width: roundToEven(symbol.size.width * scale), height: roundToEven(symbol.size.height * scale) }, rotation);
  return { width: roundToEven(outline.width), height: roundToEven(outline.height) };
}

function defaultStrokeWidth({ width, height, rotation }: Size & { readonly rotation: number }, symbol: SchematicSymbol) {
  const natural = rotatedSize(symbol.size, rotation);
  return roundTo((symbol.defaultStrokeWidth * Math.max(width, height)) / Math.max(natural.width, natural.height), 2);
}

/** Size of the box around a rotated rectangle. Quarter turns are handled apart to keep them exact. */
function rotatedSize({ width, height }: Size, rotation: number): Size {
  if (rotation % 180 === 0) return { width, height };
  if (rotation % 90 === 0) return { width: height, height: width };
  const cos = Math.abs(Math.cos((rotation * Math.PI) / 180)),
    sin = Math.abs(Math.sin((rotation * Math.PI) / 180));
  return { width: width * cos + height * sin, height: width * sin + height * cos };
}

// Drawing

const pathCache = new WeakMap<SvgShape, Path2D>();
const outlineCache = new WeakMap<SvgDrawing, Path2D>();

function pathOf(shape: SvgShape): Path2D {
  let path = pathCache.get(shape);
  if (!path) pathCache.set(shape, (path = new Path2D(shape.d)));
  return path;
}

const isOutline = (shape: SvgShape) => shape.isClosed && shape.fill === "none";

/** All closed outlines combined: the area that shows whether a valve is open or closed. */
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
    stateColor: string | null;
  },
) {
  const { strokeWidth } = style;
  const { shapes, bounds } = symbol.drawing;
  const { scale, pivot, offset } = fitSymbol(symbol, rect, style.rotation, strokeWidth);
  if (scale <= 0) return;

  /** Draws in the shape's own coordinates. Line widths are divided by its scale to stay constant on the canvas. */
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
    // Dark edges inside the coloured area keep the symbol's own lines readable on it.
    const area = outlinePathOf(symbol.drawing);
    const edge = Math.max(0.5, strokeWidth * 0.35) * 2;
    ctx.save();
    ctx.fillStyle = style.stateColor;
    ctx.fill(area, "evenodd");
    ctx.clip(area, "evenodd");
    ctx.strokeStyle = "rgba(0, 0, 0, 0.78)";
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

  const paint = (value: string) => (value === "currentColor" ? style.strokeColor : value);
  for (const shape of shapes) {
    inShape(shape, (path, shapeScale) => {
      if (shape.fill !== "none") {
        ctx.fillStyle = paint(shape.fill);
        ctx.fill(path);
      }
      if (shape.stroke !== "none" && strokeWidth > 0) {
        ctx.strokeStyle = paint(shape.stroke);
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

/** Largest scale at which the drawing and its line width fit in `rect`, keeping the flow point on the connection ports. */
function fitSymbol(symbol: SchematicSymbol, rect: Rect, rotation: number, strokeWidth: number) {
  const { bounds } = symbol.drawing;
  if (rotation % 90 !== 0) {
    const outline = rotatedSize(bounds, rotation);
    const scale = Math.min(Math.max(0, rect.width - strokeWidth) / outline.width, Math.max(0, rect.height - strokeWidth) / outline.height);
    return { scale, pivot: centerOf(bounds), offset: { x: 0, y: 0 } };
  }

  const { width, height } = rotatedSize(rect, rotation);
  const { flow } = symbol;
  const pivot = symbol.flowOrigin ?? centerOf(bounds);
  /** Scale that fits `length` of drawing into `room` on one side of the flow point. */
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
