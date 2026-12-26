import { isFiniteNumber } from "../../../lib/values.ts";
import type { Rect } from "../model/geometry.ts";

/**
 * Reads the drawable shapes out of an SVG file.
 * Hand-written because schematics are also read on the server, where the browser's DOMParser does not exist.
 */

/** The six numbers of an SVG `matrix(a b c d e f)`. */
export type Matrix = readonly [number, number, number, number, number, number];

interface Paint {
  /** "none", a hex colour, or "currentColor" for parts that follow the widget's own colour. */
  readonly fill: string;
  readonly stroke: string;
  readonly strokeWidth?: number;
  readonly dash: readonly number[];
  readonly cap: CanvasLineCap;
  readonly join: CanvasLineJoin;
  readonly matrix: Matrix;
}

export interface SvgShape extends Paint {
  /** SVG path data. */
  readonly d: string;
  readonly isClosed: boolean;
}

export interface SvgDrawing {
  readonly title: string;
  readonly bounds: Rect;
  readonly strokeWidth: number;
  readonly shapes: readonly SvgShape[];
}

type Attributes = Readonly<Record<string, string>>;

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
const ROOT_PAINT: Paint = { fill: "currentColor", stroke: "none", dash: [], cap: "round", join: "round", matrix: IDENTITY };
const NUMBER = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g;
const PATH_TOKEN = /[a-zA-Z]|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g;
// Every character can match in one way only, here and below. Otherwise the time to give up on broken text explodes with its length.
const TAG = /<(\/?)([a-zA-Z][\w:-]*)(?=[\s/>])([^<>]*)>/g;
const ATTRIBUTE = /(?<![\w:.-])([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const LINE_CAPS: readonly CanvasLineCap[] = ["butt", "round", "square"];
const LINE_JOINS: readonly CanvasLineJoin[] = ["bevel", "miter", "round"];
/** Elements whose contents are never drawn directly. */
const IGNORED_TAGS = new Set(["defs", "clippath", "mask", "pattern", "lineargradient", "radialgradient", "style", "script", "metadata"]);

export function parseSvg(source: string): SvgDrawing | null {
  if (!source.includes("<svg")) return null;
  const svg = source.replace(/<!--[\s\S]*?(?:-->|$)|<\?[\s\S]*?(?:\?>|$)|<!DOCTYPE[\s\S]*?(?:>|$)/gi, "");
  const shapes: SvgShape[] = [];
  const bounds = new Bounds();
  const parents: Paint[] = [ROOT_PAINT];
  let ignoredDepth = 0;
  let strokeWidth: number | undefined;

  for (const [, closing, rawTag, rawAttributes] of svg.matchAll(TAG)) {
    const tag = rawTag.toLowerCase();
    const selfClosing = rawAttributes.trimEnd().endsWith("/");
    if (IGNORED_TAGS.has(tag)) {
      if (closing) ignoredDepth = Math.max(0, ignoredDepth - 1);
      else if (!selfClosing) ignoredDepth++;
      continue;
    }
    if (ignoredDepth > 0) continue;
    if (closing) {
      if (parents.length > 1) parents.pop();
      continue;
    }

    const attributes = readAttributes(rawAttributes);
    const paint = readPaint(parents[parents.length - 1], attributes);
    strokeWidth ??= paint.strokeWidth || undefined;
    bounds.matrix = paint.matrix;
    const shape = readShape(tag, attributes, bounds);
    if (shape && (paint.fill !== "none" || paint.stroke !== "none")) shapes.push({ ...paint, ...shape });
    if (!selfClosing) parents.push(paint);
  }

  const rect = bounds.rect();
  if (shapes.length === 0 || !rect) return null;
  const title = /<title[^<>]*>([^<]*)/i.exec(svg)?.[1].replace(/\s+/g, " ").trim() ?? "";
  return { title, bounds: rect, strokeWidth: strokeWidth ?? 1.35, shapes };
}

export const svgMatrix = (m: Matrix) => (m.every((n, i) => n === IDENTITY[i]) ? undefined : `matrix(${m.join(" ")})`);

// Attributes and styles

const readNumbers = (raw: string) => (raw.match(NUMBER) ?? []).map(Number).filter(isFiniteNumber);

function readNumber(attributes: Attributes, name: string, fallback = 0): number {
  const value = Number.parseFloat(attributes[name] ?? "");
  return Number.isFinite(value) ? value : fallback;
}

/** Attributes by lowercase name, including declarations inside `style="…"`. */
function readAttributes(raw: string): Attributes {
  const attributes: Record<string, string> = {};
  for (const [, name, double, single] of raw.matchAll(ATTRIBUTE)) attributes[name.toLowerCase()] = double ?? single ?? "";
  for (const declaration of attributes.style?.split(";") ?? []) {
    const [name, ...value] = declaration.split(":");
    attributes[name.trim().toLowerCase()] ??= value.join(":").trim();
  }
  return attributes;
}

/** Black counts as "follow the widget's colour", because that is how most symbol files are drawn. */
function readColor(raw: string | undefined, inherited: string): string {
  const value = raw?.trim().toLowerCase();
  if (!value) return inherited;
  if (value === "none" || value === "transparent") return "none";
  return HEX_COLOR.test(value) && value !== "#000" && value !== "#000000" ? value : "currentColor";
}

function readPaint(parent: Paint, attributes: Attributes): Paint {
  const strokeWidth = readNumber(attributes, "stroke-width", -1);
  const dash = attributes["stroke-dasharray"];
  return {
    fill: readColor(attributes.fill, parent.fill),
    stroke: readColor(attributes.stroke, parent.stroke),
    strokeWidth: strokeWidth >= 0 ? strokeWidth : parent.strokeWidth,
    dash: dash === undefined ? parent.dash : readNumbers(dash).filter((n) => n >= 0),
    cap: LINE_CAPS.find((cap) => cap === attributes["stroke-linecap"]) ?? parent.cap,
    join: LINE_JOINS.find((join) => join === attributes["stroke-linejoin"]) ?? parent.join,
    matrix: attributes.transform ? multiply(parent.matrix, readTransform(attributes.transform)) : parent.matrix,
  };
}

// Transforms

const multiply = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[2] * b[1],
  a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3],
  a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4],
  a[1] * b[4] + a[3] * b[5] + a[5],
];

const readTransform = (raw: string): Matrix =>
  [...raw.matchAll(/(?<![a-zA-Z])([a-zA-Z]+)\s*\(([^()]*)\)/g)]
    .map(([, name, args]) => transformMatrix(name.toLowerCase(), readNumbers(args)))
    .reduce(multiply, IDENTITY);

function transformMatrix(name: string, args: readonly number[]): Matrix {
  if (args.length === 0) return IDENTITY;
  const [a, b, c, d, e, f] = args;
  const angle = (a * Math.PI) / 180;
  switch (name) {
    case "translate":
      return [1, 0, 0, 1, a, b ?? 0];
    case "scale":
      return [a, 0, 0, b ?? a, 0, 0];
    case "rotate": {
      const rotation: Matrix = [Math.cos(angle), Math.sin(angle), -Math.sin(angle), Math.cos(angle), 0, 0];
      return args.length < 3 ? rotation : [[1, 0, 0, 1, b, c] as const, rotation, [1, 0, 0, 1, -b, -c] as const].reduce(multiply);
    }
    case "skewx":
      return [1, 0, Math.tan(angle), 1, 0, 0];
    case "skewy":
      return [1, Math.tan(angle), 0, 1, 0, 0];
    case "matrix":
      return args.length >= 6 ? [a, b, c, d, e, f] : IDENTITY;
    default:
      return IDENTITY;
  }
}

// Shapes

/** Grows to contain every point added, after applying the current matrix. */
class Bounds {
  matrix: Matrix = IDENTITY;
  private minX = Infinity;
  private minY = Infinity;
  private maxX = -Infinity;
  private maxY = -Infinity;

  /** `spreadX/Y` is how far the shape reaches around the point, already transformed. */
  add(x: number, y: number, spreadX = 0, spreadY = 0) {
    const m = this.matrix;
    const tx = m[0] * x + m[2] * y + m[4];
    const ty = m[1] * x + m[3] * y + m[5];
    if (!Number.isFinite(tx) || !Number.isFinite(ty)) return; // Path data that ends early.
    this.minX = Math.min(this.minX, tx - spreadX);
    this.minY = Math.min(this.minY, ty - spreadY);
    this.maxX = Math.max(this.maxX, tx + spreadX);
    this.maxY = Math.max(this.maxY, ty + spreadY);
  }

  addEllipse(cx: number, cy: number, rx: number, ry: number) {
    const m = this.matrix;
    this.add(cx, cy, Math.hypot(m[0] * rx, m[2] * ry), Math.hypot(m[1] * rx, m[3] * ry));
  }

  rect(): Rect | null {
    if (!Number.isFinite(this.minX)) return null;
    return { x: this.minX, y: this.minY, width: this.maxX - this.minX, height: this.maxY - this.minY };
  }
}

/** Converts any supported element to path data, adding its extent to `bounds`. */
function readShape(tag: string, attributes: Attributes, bounds: Bounds): Pick<SvgShape, "d" | "isClosed"> | null {
  const read = (name: string, fallback?: number) => readNumber(attributes, name, fallback);
  switch (tag) {
    case "path": {
      const d = attributes.d?.trim();
      if (!d) return null;
      addPathBounds(bounds, d);
      return { d, isClosed: /z/i.test(d) };
    }
    case "line":
      return readPoints([read("x1"), read("y1"), read("x2"), read("y2")], false, bounds);
    case "polyline":
    case "polygon":
      return readPoints(readNumbers(attributes.points ?? ""), tag === "polygon", bounds);
    case "rect": {
      const x = read("x"),
        y = read("y"),
        w = read("width"),
        h = read("height");
      if (w <= 0 || h <= 0) return null;
      const corners = readPoints([x, y, x + w, y, x + w, y + h, x, y + h], true, bounds);
      const rx = Math.min(w / 2, Math.max(0, read("rx", read("ry"))));
      const ry = Math.min(h / 2, Math.max(0, read("ry", rx)));
      if (rx === 0 || ry === 0) return corners;
      const arc = `A ${rx} ${ry} 0 0 1`;
      return {
        d: `M ${x + rx} ${y} H ${x + w - rx} ${arc} ${x + w} ${y + ry} V ${y + h - ry} ${arc} ${x + w - rx} ${y + h} H ${x + rx} ${arc} ${x} ${y + h - ry} V ${y + ry} ${arc} ${x + rx} ${y} Z`,
        isClosed: true,
      };
    }
    case "circle":
    case "ellipse": {
      const cx = read("cx"),
        cy = read("cy");
      const rx = read(tag === "circle" ? "r" : "rx");
      const ry = tag === "circle" ? rx : read("ry");
      if (rx <= 0 || ry <= 0) return null;
      bounds.addEllipse(cx, cy, rx, ry);
      return { d: `M ${cx - rx} ${cy} A ${rx} ${ry} 0 1 0 ${cx + rx} ${cy} A ${rx} ${ry} 0 1 0 ${cx - rx} ${cy} Z`, isClosed: true };
    }
    default:
      return null;
  }
}

/** Straight lines through a flat list of coordinates: x, y, x, y… */
function readPoints(coordinates: readonly number[], isClosed: boolean, bounds: Bounds) {
  if (coordinates.length < 4) return null;
  const parts: string[] = [];
  for (let i = 0; i + 1 < coordinates.length; i += 2) {
    bounds.add(coordinates[i], coordinates[i + 1]);
    parts.push(`${i === 0 ? "M" : "L"} ${coordinates[i]} ${coordinates[i + 1]}`);
  }
  return { d: parts.join(" ") + (isClosed ? " Z" : ""), isClosed };
}

/** Walks path data command by command. Curves are measured by sampling points along them. */
function addPathBounds(bounds: Bounds, d: string) {
  const tokens = d.match(PATH_TOKEN) ?? [];
  let next = 0;
  let command = "";
  let previous = "";
  let x = 0,
    y = 0,
    startX = 0,
    startY = 0,
    controlX = 0,
    controlY = 0;

  while (next < tokens.length) {
    if (/[a-zA-Z]/.test(tokens[next])) command = tokens[next++];
    const type = command.toUpperCase();
    const originX = command === type ? 0 : x;
    const originY = command === type ? 0 : y;
    const read = (origin = 0) => Number(tokens[next++]) + origin;
    /** S and T continue the previous curve by mirroring its control point. */
    const mirrored = (curves: string) => (curves.includes(previous) ? [2 * x - controlX, 2 * y - controlY] : [x, y]);

    if (type === "Z") {
      x = startX;
      y = startY;
      command = ""; // Takes no numbers, so any that follow are skipped below.
    } else if (type === "M" || type === "L") {
      x = read(originX);
      y = read(originY);
      bounds.add(x, y);
      if (type === "M") {
        startX = x;
        startY = y;
        command = command === "M" ? "L" : "l"; // Further coordinate pairs after M are lines.
      }
    } else if (type === "H") {
      x = read(originX);
      bounds.add(x, y);
    } else if (type === "V") {
      y = read(originY);
      bounds.add(x, y);
    } else if (type === "C" || type === "S") {
      const [x1, y1] = type === "C" ? [read(originX), read(originY)] : mirrored("CS");
      controlX = read(originX);
      controlY = read(originY);
      const endX = read(originX),
        endY = read(originY);
      for (let i = 1; i <= 16; i++) {
        const t = i / 16;
        bounds.add(cubic(x, x1, controlX, endX, t), cubic(y, y1, controlY, endY, t));
      }
      x = endX;
      y = endY;
    } else if (type === "Q" || type === "T") {
      [controlX, controlY] = type === "Q" ? [read(originX), read(originY)] : mirrored("QT");
      const endX = read(originX),
        endY = read(originY);
      for (let i = 1; i <= 12; i++) {
        const t = i / 12;
        bounds.add(quadratic(x, controlX, endX, t), quadratic(y, controlY, endY, t));
      }
      x = endX;
      y = endY;
    } else if (type === "A") {
      const rx = read(),
        ry = read(),
        rotation = read(),
        largeArc = read(),
        sweep = read();
      const endX = read(originX),
        endY = read(originY);
      addArcBounds(bounds, x, y, rx, ry, rotation, largeArc !== 0, sweep !== 0, endX, endY);
      x = endX;
      y = endY;
    } else {
      next++;
    }
    previous = type;
  }
}

const cubic = (a: number, b: number, c: number, d: number, t: number) =>
  (1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t ** 2 * c + t ** 3 * d;

const quadratic = (a: number, b: number, c: number, t: number) => (1 - t) ** 2 * a + 2 * (1 - t) * t * b + t ** 2 * c;

/** Converts an SVG arc to its centre and angles (SVG 1.1 appendix F.6.5), then samples it. */
function addArcBounds(
  bounds: Bounds,
  x1: number,
  y1: number,
  rawRx: number,
  rawRy: number,
  rotation: number,
  largeArc: boolean,
  sweep: boolean,
  x2: number,
  y2: number,
) {
  let rx = Math.abs(rawRx),
    ry = Math.abs(rawRy);
  if (rx < 1e-6 || ry < 1e-6 || Math.hypot(x1 - x2, y1 - y2) < 1e-6) {
    bounds.add(x2, y2);
    return;
  }
  const cos = Math.cos((rotation * Math.PI) / 180),
    sin = Math.sin((rotation * Math.PI) / 180);
  const dx = (cos * (x1 - x2) + sin * (y1 - y2)) / 2;
  const dy = (cos * (y1 - y2) - sin * (x1 - x2)) / 2;
  // Radii too small to span the two points are scaled up until they just fit.
  const stretch = Math.max(1, Math.hypot(dx / rx, dy / ry));
  rx *= stretch;
  ry *= stretch;

  const reach = (rx * dy) ** 2 + (ry * dx) ** 2;
  const offset = (largeArc === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (rx * ry) ** 2 - reach) / reach);
  const cx = (offset * rx * dy) / ry,
    cy = (-offset * ry * dx) / rx;
  const start = Math.atan2((dy - cy) / ry, (dx - cx) / rx);
  let turn = Math.atan2((-dy - cy) / ry, (-dx - cx) / rx) - start;
  if (sweep && turn < 0) turn += Math.PI * 2;
  if (!sweep && turn > 0) turn -= Math.PI * 2;

  for (let i = 1; i <= 24; i++) {
    const angle = start + (turn * i) / 24;
    const px = cx + rx * Math.cos(angle),
      py = cy + ry * Math.sin(angle);
    bounds.add(cos * px - sin * py + (x1 + x2) / 2, sin * px + cos * py + (y1 + y2) / 2);
  }
}
