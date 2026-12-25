import type { Rect } from "./types.ts";

export type Matrix2D = readonly [number, number, number, number, number, number];

export interface ParsedSvgShape {
  readonly d: string;
  readonly matrix: Matrix2D;
  readonly closed: boolean;
  readonly fill: "none" | "currentColor" | string;
  readonly stroke: "none" | "currentColor" | string;
  readonly strokeWidth?: number;
  readonly strokeDasharray?: readonly number[];
  readonly strokeLinecap?: CanvasLineCap;
  readonly strokeLinejoin?: CanvasLineJoin;
}

export interface SvgBounds {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

export interface ParsedSvgSymbol {
  readonly title: string | null;
  readonly viewBox: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  readonly bounds: SvgBounds;
  readonly defaultStrokeWidth: number;
  readonly shapes: readonly ParsedSvgShape[];
}

const IDENTITY: Matrix2D = [1, 0, 0, 1, 0, 0];

function mulMatrix(m1: Matrix2D, m2: Matrix2D): Matrix2D {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function applyMatrix(m: Matrix2D, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function matrixUniformScale(m: Matrix2D): number {
  const sx = Math.hypot(m[0], m[1]);
  const sy = Math.hypot(m[2], m[3]);
  return Math.max(1e-6, (sx + sy) / 2);
}

function parseNumberList(raw: string): number[] {
  const matches = raw.match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g);
  return matches ? matches.map(Number).filter(Number.isFinite) : [];
}

export function parseSvgTransform(raw: string | undefined): Matrix2D {
  if (!raw) return IDENTITY;
  let m: Matrix2D = IDENTITY;
  const re = /([a-zA-Z]+)\s*\(([^)]*)\)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(raw)) !== null) {
    const fn = match[1].toLowerCase();
    const args = parseNumberList(match[2]);
    let next: Matrix2D = IDENTITY;
    if (fn === "translate" && args.length >= 1) {
      next = [1, 0, 0, 1, args[0], args[1] ?? 0];
    } else if (fn === "scale" && args.length >= 1) {
      const sx = args[0];
      const sy = args[1] ?? sx;
      next = [sx, 0, 0, sy, 0, 0];
    } else if (fn === "rotate" && args.length >= 1) {
      const rad = (args[0] * Math.PI) / 180;
      const c = Math.cos(rad);
      const s = Math.sin(rad);
      const rot: Matrix2D = [c, s, -s, c, 0, 0];
      if (args.length >= 3) {
        const cx = args[1];
        const cy = args[2];
        next = mulMatrix(mulMatrix([1, 0, 0, 1, cx, cy], rot), [1, 0, 0, 1, -cx, -cy]);
      } else {
        next = rot;
      }
    } else if (fn === "skewx" && args.length >= 1) {
      next = [1, 0, Math.tan((args[0] * Math.PI) / 180), 1, 0, 0];
    } else if (fn === "skewy" && args.length >= 1) {
      next = [1, Math.tan((args[0] * Math.PI) / 180), 0, 1, 0, 0];
    } else if (fn === "matrix" && args.length >= 6) {
      next = [args[0], args[1], args[2], args[3], args[4], args[5]];
    }
    m = mulMatrix(m, next);
  }
  return m;
}

interface BoundsAcc {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function addPoint(acc: BoundsAcc, m: Matrix2D, x: number, y: number) {
  const [tx, ty] = applyMatrix(m, x, y);
  if (tx < acc.minX) acc.minX = tx;
  if (ty < acc.minY) acc.minY = ty;
  if (tx > acc.maxX) acc.maxX = tx;
  if (ty > acc.maxY) acc.maxY = ty;
}

function sampleArcBounds(
  acc: BoundsAcc,
  m: Matrix2D,
  x1: number,
  y1: number,
  rxIn: number,
  ryIn: number,
  rotDeg: number,
  largeArc: number,
  sweep: number,
  x2: number,
  y2: number,
) {
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (rx < 1e-6 || ry < 1e-6 || (Math.abs(x1 - x2) < 1e-6 && Math.abs(y1 - y2) < 1e-6)) {
    addPoint(acc, m, x2, y2);
    return;
  }
  const phi = (rotDeg * Math.PI) / 180;
  const cosP = Math.cos(phi);
  const sinP = Math.sin(phi);
  const dx2 = (x1 - x2) / 2;
  const dy2 = (y1 - y2) / 2;
  const x1p = cosP * dx2 + sinP * dy2;
  const y1p = -sinP * dx2 + cosP * dy2;

  const rx2 = rx * rx;
  const ry2 = ry * ry;
  const x1p2 = x1p * x1p;
  const y1p2 = y1p * y1p;
  const lambda = x1p2 / rx2 + y1p2 / ry2;
  if (lambda > 1) {
    const s = Math.sqrt(lambda);
    rx *= s;
    ry *= s;
  }

  const rxSq = rx * rx;
  const rySq = ry * ry;
  const num = Math.max(0, rxSq * rySq - rxSq * y1p2 - rySq * x1p2);
  const den = rxSq * y1p2 + rySq * x1p2;
  const coef = (largeArc === sweep ? -1 : 1) * (den > 1e-12 ? Math.sqrt(num / den) : 0);
  const cxp = (coef * rx * y1p) / ry;
  const cyp = (-coef * ry * x1p) / rx;
  const cx = cosP * cxp - sinP * cyp + (x1 + x2) / 2;
  const cy = sinP * cxp + cosP * cyp + (y1 + y2) / 2;

  const vecAngle = (ux: number, uy: number, vx: number, vy: number) => {
    const dot = ux * vx + uy * vy;
    const len = Math.hypot(ux, uy) * Math.hypot(vx, vy);
    const cos = Math.max(-1, Math.min(1, len > 1e-12 ? dot / len : 1));
    return (ux * vy - uy * vx < 0 ? -1 : 1) * Math.acos(cos);
  };

  const vx1 = (x1p - cxp) / rx;
  const vy1 = (y1p - cyp) / ry;
  const vx2 = (-x1p - cxp) / rx;
  const vy2 = (-y1p - cyp) / ry;
  const theta1 = vecAngle(1, 0, vx1, vy1);
  let dTheta = vecAngle(vx1, vy1, vx2, vy2);
  if (!sweep && dTheta > 0) dTheta -= Math.PI * 2;
  else if (sweep && dTheta < 0) dTheta += Math.PI * 2;

  const steps = 24;
  for (let i = 1; i <= steps; i++) {
    const t = theta1 + (dTheta * i) / steps;
    const ct = Math.cos(t);
    const st = Math.sin(t);
    addPoint(acc, m, cx + cosP * rx * ct - sinP * ry * st, cy + sinP * rx * ct + cosP * ry * st);
  }
}

function measurePathBounds(acc: BoundsAcc, m: Matrix2D, d: string) {
  const tokenRe = /[a-zA-Z]|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g;
  const tokens = d.match(tokenRe);
  if (!tokens) return;

  let i = 0;
  let cmd = "";
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let prevCtrlX = 0;
  let prevCtrlY = 0;
  let prevCmd = "";

  const isCmd = (tok: string | undefined) => Boolean(tok && /^[a-zA-Z]$/.test(tok));
  const nextNum = () => Number(tokens[i++]);

  const sampleCubic = (x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number) => {
    for (let s = 1; s <= 16; s++) {
      const t = s / 16;
      const u = 1 - t;
      addPoint(
        acc,
        m,
        u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3,
        u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3,
      );
    }
  };
  const sampleQuad = (x0: number, y0: number, x1: number, y1: number, x2: number, y2: number) => {
    for (let s = 1; s <= 12; s++) {
      const t = s / 12;
      const u = 1 - t;
      addPoint(acc, m, u * u * x0 + 2 * u * t * x1 + t * t * x2, u * u * y0 + 2 * u * t * y1 + t * t * y2);
    }
  };

  while (i < tokens.length) {
    if (isCmd(tokens[i])) cmd = tokens[i++];
    if (!cmd) break;
    const upper = cmd.toUpperCase();
    const rel = cmd !== upper;

    if (upper === "Z") {
      cx = sx;
      cy = sy;
      prevCmd = upper;
      continue;
    }

    if (upper === "M") {
      if (i + 1 >= tokens.length) break;
      const x = nextNum() + (rel ? cx : 0);
      const y = nextNum() + (rel ? cy : 0);
      cx = sx = x;
      cy = sy = y;
      addPoint(acc, m, cx, cy);
      cmd = rel ? "l" : "L";
      prevCmd = "M";
    } else if (upper === "L") {
      if (i + 1 >= tokens.length) break;
      cx = nextNum() + (rel ? cx : 0);
      cy = nextNum() + (rel ? cy : 0);
      addPoint(acc, m, cx, cy);
      prevCmd = "L";
    } else if (upper === "H") {
      if (i >= tokens.length) break;
      cx = nextNum() + (rel ? cx : 0);
      addPoint(acc, m, cx, cy);
      prevCmd = "H";
    } else if (upper === "V") {
      if (i >= tokens.length) break;
      cy = nextNum() + (rel ? cy : 0);
      addPoint(acc, m, cx, cy);
      prevCmd = "V";
    } else if (upper === "C") {
      if (i + 5 >= tokens.length) break;
      const x1 = nextNum() + (rel ? cx : 0);
      const y1 = nextNum() + (rel ? cy : 0);
      const x2 = nextNum() + (rel ? cx : 0);
      const y2 = nextNum() + (rel ? cy : 0);
      const x3 = nextNum() + (rel ? cx : 0);
      const y3 = nextNum() + (rel ? cy : 0);
      sampleCubic(cx, cy, x1, y1, x2, y2, x3, y3);
      prevCtrlX = x2;
      prevCtrlY = y2;
      cx = x3;
      cy = y3;
      prevCmd = "C";
    } else if (upper === "S") {
      if (i + 3 >= tokens.length) break;
      const x1 = prevCmd === "C" || prevCmd === "S" ? 2 * cx - prevCtrlX : cx;
      const y1 = prevCmd === "C" || prevCmd === "S" ? 2 * cy - prevCtrlY : cy;
      const x2 = nextNum() + (rel ? cx : 0);
      const y2 = nextNum() + (rel ? cy : 0);
      const x3 = nextNum() + (rel ? cx : 0);
      const y3 = nextNum() + (rel ? cy : 0);
      sampleCubic(cx, cy, x1, y1, x2, y2, x3, y3);
      prevCtrlX = x2;
      prevCtrlY = y2;
      cx = x3;
      cy = y3;
      prevCmd = "S";
    } else if (upper === "Q") {
      if (i + 3 >= tokens.length) break;
      const x1 = nextNum() + (rel ? cx : 0);
      const y1 = nextNum() + (rel ? cy : 0);
      const x2 = nextNum() + (rel ? cx : 0);
      const y2 = nextNum() + (rel ? cy : 0);
      sampleQuad(cx, cy, x1, y1, x2, y2);
      prevCtrlX = x1;
      prevCtrlY = y1;
      cx = x2;
      cy = y2;
      prevCmd = "Q";
    } else if (upper === "T") {
      if (i + 1 >= tokens.length) break;
      const x1 = prevCmd === "Q" || prevCmd === "T" ? 2 * cx - prevCtrlX : cx;
      const y1 = prevCmd === "Q" || prevCmd === "T" ? 2 * cy - prevCtrlY : cy;
      const x2 = nextNum() + (rel ? cx : 0);
      const y2 = nextNum() + (rel ? cy : 0);
      sampleQuad(cx, cy, x1, y1, x2, y2);
      prevCtrlX = x1;
      prevCtrlY = y1;
      cx = x2;
      cy = y2;
      prevCmd = "T";
    } else if (upper === "A") {
      if (i + 6 >= tokens.length) break;
      const rx = nextNum();
      const ry = nextNum();
      const rot = nextNum();
      const largeArc = nextNum();
      const sweep = nextNum();
      const x2 = nextNum() + (rel ? cx : 0);
      const y2 = nextNum() + (rel ? cy : 0);
      sampleArcBounds(acc, m, cx, cy, rx, ry, rot, largeArc, sweep, x2, y2);
      cx = x2;
      cy = y2;
      prevCmd = "A";
    } else {
      i++;
    }
  }
}

interface StyleState {
  matrix: Matrix2D;
  fill: "none" | "currentColor" | string;
  stroke: "none" | "currentColor" | string;
  strokeWidth?: number;
  strokeDasharray?: readonly number[];
  strokeLinecap?: CanvasLineCap;
  strokeLinejoin?: CanvasLineJoin;
}

const VALID_LINECAP = new Set<CanvasLineCap>(["butt", "round", "square"]);
const VALID_LINEJOIN = new Set<CanvasLineJoin>(["bevel", "miter", "round"]);

function parseAttrs(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? "";
  }
  if (attrs.style) {
    for (const part of attrs.style.split(";")) {
      const idx = part.indexOf(":");
      if (idx <= 0) continue;
      const k = part.slice(0, idx).trim().toLowerCase();
      const v = part.slice(idx + 1).trim();
      if (k && v && !(k in attrs)) attrs[k] = v;
    }
  }
  return attrs;
}

function normalizePaint(raw: string | undefined, fallback: string): "none" | "currentColor" | string {
  if (!raw) return fallback;
  const v = raw.trim();
  const lower = v.toLowerCase();
  if (lower === "none" || lower === "transparent") return "none";
  if (lower === "currentcolor" || lower === "#000" || lower === "#000000" || lower === "black") {
    return "currentColor";
  }
  if (/^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v)) return v;
  return "currentColor";
}

function deriveStyle(parent: StyleState, attrs: Record<string, string>): StyleState {
  const swRaw = attrs["stroke-width"] ? Number.parseFloat(attrs["stroke-width"]) : Number.NaN;
  const dashRaw = attrs["stroke-dasharray"];
  const dash =
    dashRaw === undefined
      ? parent.strokeDasharray
      : dashRaw.trim().toLowerCase() === "none"
        ? undefined
        : (() => {
            const nums = parseNumberList(dashRaw).filter((n) => n >= 0);
            return nums.length > 0 ? nums : undefined;
          })();
  const cap = attrs["stroke-linecap"] as CanvasLineCap | undefined;
  const join = attrs["stroke-linejoin"] as CanvasLineJoin | undefined;

  return {
    matrix: attrs.transform ? mulMatrix(parent.matrix, parseSvgTransform(attrs.transform)) : parent.matrix,
    fill: attrs.fill !== undefined ? normalizePaint(attrs.fill, parent.fill) : parent.fill,
    stroke: attrs.stroke !== undefined ? normalizePaint(attrs.stroke, parent.stroke) : parent.stroke,
    strokeWidth: Number.isFinite(swRaw) && swRaw >= 0 ? swRaw : parent.strokeWidth,
    strokeDasharray: dash,
    strokeLinecap: cap && VALID_LINECAP.has(cap) ? cap : parent.strokeLinecap,
    strokeLinejoin: join && VALID_LINEJOIN.has(join) ? join : parent.strokeLinejoin,
  };
}

function numAttr(attrs: Record<string, string>, key: string, fallback = 0): number {
  const n = attrs[key] !== undefined ? Number.parseFloat(attrs[key]) : Number.NaN;
  return Number.isFinite(n) ? n : fallback;
}

function elementToPath(
  tag: string,
  attrs: Record<string, string>,
  acc: BoundsAcc,
  matrix: Matrix2D,
): { d: string; closed: boolean } | null {
  if (tag === "path") {
    const d = attrs.d?.trim();
    if (!d) return null;
    measurePathBounds(acc, matrix, d);
    return { d, closed: /[zZ]/.test(d) };
  }
  if (tag === "line") {
    const x1 = numAttr(attrs, "x1");
    const y1 = numAttr(attrs, "y1");
    const x2 = numAttr(attrs, "x2");
    const y2 = numAttr(attrs, "y2");
    addPoint(acc, matrix, x1, y1);
    addPoint(acc, matrix, x2, y2);
    return { d: `M ${x1} ${y1} L ${x2} ${y2}`, closed: false };
  }
  if (tag === "polygon" || tag === "polyline") {
    const pts = parseNumberList(attrs.points ?? "");
    if (pts.length < 4) return null;
    const parts: string[] = [];
    for (let i = 0; i + 1 < pts.length; i += 2) {
      addPoint(acc, matrix, pts[i], pts[i + 1]);
      parts.push(`${i === 0 ? "M" : "L"} ${pts[i]} ${pts[i + 1]}`);
    }
    const closed = tag === "polygon";
    if (closed) parts.push("Z");
    return { d: parts.join(" "), closed };
  }
  if (tag === "rect") {
    const x = numAttr(attrs, "x");
    const y = numAttr(attrs, "y");
    const w = numAttr(attrs, "width");
    const h = numAttr(attrs, "height");
    if (w <= 0 || h <= 0) return null;
    addPoint(acc, matrix, x, y);
    addPoint(acc, matrix, x + w, y);
    addPoint(acc, matrix, x + w, y + h);
    addPoint(acc, matrix, x, y + h);
    const rx = Math.min(w / 2, Math.max(0, numAttr(attrs, "rx", numAttr(attrs, "ry"))));
    const ry = Math.min(h / 2, Math.max(0, numAttr(attrs, "ry", rx)));
    if (rx > 0 && ry > 0) {
      return {
        d: `M ${x + rx} ${y} H ${x + w - rx} A ${rx} ${ry} 0 0 1 ${x + w} ${y + ry} V ${y + h - ry} A ${rx} ${ry} 0 0 1 ${x + w - rx} ${y + h} H ${x + rx} A ${rx} ${ry} 0 0 1 ${x} ${y + h - ry} V ${y + ry} A ${rx} ${ry} 0 0 1 ${x + rx} ${y} Z`,
        closed: true,
      };
    }
    return { d: `M ${x} ${y} H ${x + w} V ${y + h} H ${x} Z`, closed: true };
  }
  if (tag === "circle" || tag === "ellipse") {
    const cx = numAttr(attrs, "cx");
    const cy = numAttr(attrs, "cy");
    const rx = tag === "circle" ? numAttr(attrs, "r") : numAttr(attrs, "rx");
    const ry = tag === "circle" ? rx : numAttr(attrs, "ry");
    if (rx <= 0 || ry <= 0) return null;
    for (let s = 0; s < 32; s++) {
      const a = (s * Math.PI * 2) / 32;
      addPoint(acc, matrix, cx + Math.cos(a) * rx, cy + Math.sin(a) * ry);
    }
    return {
      d: `M ${cx - rx} ${cy} A ${rx} ${ry} 0 1 0 ${cx + rx} ${cy} A ${rx} ${ry} 0 1 0 ${cx - rx} ${cy} Z`,
      closed: true,
    };
  }
  return null;
}

const SKIP_CONTAINER_TAGS = new Set(["defs", "clippath", "mask", "pattern", "lineargradient", "radialgradient", "style", "script", "metadata"]);

export function parseSvgSymbol(rawSvg: string): ParsedSvgSymbol | null {
  if (typeof rawSvg !== "string" || !rawSvg.includes("<svg")) return null;
  const cleaned = rawSvg
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<\?[\s\S]*?\?>/g, "")
    .replace(/<!DOCTYPE[\s\S]*?>/gi, "");

  const titleMatch = cleaned.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1].replace(/\s+/g, " ").trim() || null : null;

  let viewBox = { x: 0, y: 0, width: 64, height: 64 };
  const shapes: ParsedSvgShape[] = [];
  const acc: BoundsAcc = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  const stack: StyleState[] = [
    {
      matrix: IDENTITY,
      fill: "currentColor",
      stroke: "none",
      strokeWidth: undefined,
      strokeLinecap: "round",
      strokeLinejoin: "round",
    },
  ];
  let skipDepth = 0;
  let firstStrokeWidth: number | undefined;

  const tagRe = /<\s*(\/?)\s*([a-zA-Z][\w:-]*)((?:\s+[^<>]*?)?)\s*(\/?)\s*>/g;
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(cleaned)) !== null) {
    const isClose = match[1] === "/";
    const tag = match[2].toLowerCase();
    const rawAttrs = match[3] ?? "";
    const isSelfClosing = match[4] === "/";

    if (isClose) {
      if (skipDepth > 0) {
        if (SKIP_CONTAINER_TAGS.has(tag)) skipDepth--;
      } else if (stack.length > 1) {
        stack.pop();
      }
      continue;
    }

    if (skipDepth > 0 || SKIP_CONTAINER_TAGS.has(tag)) {
      if (!isSelfClosing && SKIP_CONTAINER_TAGS.has(tag)) skipDepth++;
      continue;
    }

    const attrs = parseAttrs(rawAttrs);
    if (tag === "svg") {
      const vb = attrs.viewbox ? parseNumberList(attrs.viewbox) : [];
      if (vb.length >= 4 && vb[2] > 0 && vb[3] > 0) {
        viewBox = { x: vb[0], y: vb[1], width: vb[2], height: vb[3] };
      } else {
        const w = numAttr(attrs, "width", 64);
        const h = numAttr(attrs, "height", 64);
        if (w > 0 && h > 0) viewBox = { x: 0, y: 0, width: w, height: h };
      }
    }

    const nextStyle = deriveStyle(stack[stack.length - 1], attrs);
    if (firstStrokeWidth === undefined && nextStyle.strokeWidth !== undefined && nextStyle.strokeWidth > 0) {
      firstStrokeWidth = nextStyle.strokeWidth;
    }

    const shape = elementToPath(tag, attrs, acc, nextStyle.matrix);
    if (shape && (nextStyle.fill !== "none" || nextStyle.stroke !== "none")) {
      shapes.push({
        d: shape.d,
        matrix: nextStyle.matrix,
        closed: shape.closed,
        fill: nextStyle.fill,
        stroke: nextStyle.stroke,
        ...(nextStyle.strokeWidth !== undefined ? { strokeWidth: nextStyle.strokeWidth } : {}),
        ...(nextStyle.strokeDasharray ? { strokeDasharray: nextStyle.strokeDasharray } : {}),
        ...(nextStyle.strokeLinecap ? { strokeLinecap: nextStyle.strokeLinecap } : {}),
        ...(nextStyle.strokeLinejoin ? { strokeLinejoin: nextStyle.strokeLinejoin } : {}),
      });
    }

    if (!isSelfClosing) stack.push(nextStyle);
  }

  if (shapes.length === 0 || !Number.isFinite(acc.minX)) return null;

  return {
    title,
    viewBox,
    bounds: { minX: acc.minX, minY: acc.minY, maxX: acc.maxX, maxY: acc.maxY },
    defaultStrokeWidth: firstStrokeWidth ?? 1.35,
    shapes,
  };
}

export function formatSvgMatrix(m: Matrix2D): string | undefined {
  if (
    m[0] === 1 &&
    m[1] === 0 &&
    m[2] === 0 &&
    m[3] === 1 &&
    m[4] === 0 &&
    m[5] === 0
  ) {
    return undefined;
  }
  return `matrix(${m.join(" ")})`;
}

const path2DCache = new WeakMap<ParsedSvgSymbol, Path2D[]>();
const statePathCache = new WeakMap<ParsedSvgSymbol, Path2D | null>();

function getCompiledPaths(parsed: ParsedSvgSymbol): Path2D[] {
  let cached = path2DCache.get(parsed);
  if (!cached) {
    cached = parsed.shapes.map((s) => new Path2D(s.d));
    path2DCache.set(parsed, cached);
  }
  return cached;
}

function getStateFillPath(parsed: ParsedSvgSymbol): Path2D | null {
  const cached = statePathCache.get(parsed);
  if (cached !== undefined) return cached;
  const closedOutlines = parsed.shapes.filter((s) => s.closed && s.fill === "none");
  if (closedOutlines.length === 0) {
    statePathCache.set(parsed, null);
    return null;
  }
  const combined = new Path2D();
  for (const shape of closedOutlines) {
    const m = shape.matrix;
    combined.addPath(new Path2D(shape.d), new DOMMatrix([m[0], m[1], m[2], m[3], m[4], m[5]]));
  }
  statePathCache.set(parsed, combined);
  return combined;
}

export function drawParsedSvgSymbol(
  ctx: CanvasRenderingContext2D,
  parsed: ParsedSvgSymbol,
  rect: Rect,
  options: {
    rotationDeg: number;
    mirror?: boolean;
    pinchX: number;
    pinchY: number;
    originX: number;
    originY: number;
    left: number;
    right: number;
    above: number;
    below: number;
    strokeColor: string;
    fillColor: string | null;
    stateColor?: string | null;
    strokeWidth: number;
  },
) {
  const { rotationDeg, mirror, pinchX, pinchY, originX, originY, left, right, above, below, strokeColor, fillColor, stateColor, strokeWidth } = options;
  if (rect.width <= 0 || rect.height <= 0) return;

  const deg = ((rotationDeg % 360) + 360) % 360;
  const isCardinal = deg === 0 || deg === 90 || deg === 180 || deg === 270;
  const halfSw = strokeWidth / 2;
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;

  let k: number;
  let offsetX = 0;
  let offsetY = 0;
  let pivotX = originX;
  let pivotY = originY;

  if (isCardinal) {
    const rotated90 = deg === 90 || deg === 270;
    const unrotW = rotated90 ? rect.height : rect.width;
    const unrotH = rotated90 ? rect.width : rect.height;
    const kxLeft = left > 1e-6 ? Math.max(0, pinchX * unrotW - halfSw) / left : Infinity;
    const kxRight = right > 1e-6 ? Math.max(0, (1 - pinchX) * unrotW - halfSw) / right : Infinity;
    const kyAbove = above > 1e-6 ? Math.max(0, pinchY * unrotH - halfSw) / above : Infinity;
    const kyBelow = below > 1e-6 ? Math.max(0, (1 - pinchY) * unrotH - halfSw) / below : Infinity;
    k = Math.min(kxLeft, kxRight, kyAbove, kyBelow);
    offsetX = (pinchX - 0.5) * unrotW;
    offsetY = (pinchY - 0.5) * unrotH;
  } else {
    const rawW = Math.max(1e-6, parsed.bounds.maxX - parsed.bounds.minX);
    const rawH = Math.max(1e-6, parsed.bounds.maxY - parsed.bounds.minY);
    const rad = (deg * Math.PI) / 180;
    const c = Math.abs(Math.cos(rad));
    const s = Math.abs(Math.sin(rad));
    const rotSpanW = rawW * c + rawH * s;
    const rotSpanH = rawW * s + rawH * c;
    k = Math.min(
      Math.max(0, rect.width - strokeWidth) / rotSpanW,
      Math.max(0, rect.height - strokeWidth) / rotSpanH,
    );
    pivotX = (parsed.bounds.minX + parsed.bounds.maxX) / 2;
    pivotY = (parsed.bounds.minY + parsed.bounds.maxY) / 2;
  }

  if (!Number.isFinite(k) || k <= 0) return;

  const paths = getCompiledPaths(parsed);

  ctx.save();
  ctx.translate(cx, cy);
  if (deg !== 0) ctx.rotate((deg * Math.PI) / 180);
  if (mirror) ctx.scale(-1, 1);
  if (offsetX !== 0 || offsetY !== 0) ctx.translate(offsetX, offsetY);
  ctx.scale(k, k);
  ctx.translate(-pivotX, -pivotY);

  // Pass 1: Optional user background fill for closed outline shapes (fill="none").
  if (fillColor) {
    ctx.fillStyle = fillColor;
    let filledClosed = false;
    for (let i = 0; i < parsed.shapes.length; i++) {
      const shape = parsed.shapes[i];
      if (!shape.closed || shape.fill !== "none") continue;
      ctx.save();
      ctx.transform(shape.matrix[0], shape.matrix[1], shape.matrix[2], shape.matrix[3], shape.matrix[4], shape.matrix[5]);
      ctx.fill(paths[i]);
      ctx.restore();
      filledClosed = true;
    }
    if (!filledClosed) {
      ctx.fillRect(
        parsed.bounds.minX,
        parsed.bounds.minY,
        parsed.bounds.maxX - parsed.bounds.minX,
        parsed.bounds.maxY - parsed.bounds.minY,
      );
    }
  }

  // Pass 1.5: Interactive state indicator fill (evenodd fills the ring/space between nested strokes)
  // with a subtle dark inner stroke along ring and bar edges for contrast.
  if (stateColor) {
    const statePath = getStateFillPath(parsed);
    if (statePath) {
      ctx.save();
      ctx.fillStyle = stateColor;
      ctx.fill(statePath, "evenodd");

      ctx.clip(statePath, "evenodd");
      const contrastPx = Math.max(0.5, strokeWidth * 0.35);
      ctx.strokeStyle = "rgba(0, 0, 0, 0.78)";
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.setLineDash([]);
      if (strokeWidth > 0) {
        ctx.lineWidth = (strokeWidth + contrastPx * 2) / k;
        ctx.stroke(statePath);
      }
      for (let i = 0; i < parsed.shapes.length; i++) {
        const shape = parsed.shapes[i];
        if (shape.fill !== "currentColor") continue;
        ctx.save();
        ctx.transform(shape.matrix[0], shape.matrix[1], shape.matrix[2], shape.matrix[3], shape.matrix[4], shape.matrix[5]);
        const localScale = matrixUniformScale(shape.matrix);
        ctx.lineWidth = (contrastPx * 2) / (k * localScale);
        ctx.stroke(paths[i]);
        ctx.restore();
      }
      ctx.restore();
    }
  }

  // Pass 2: Native SVG fills and strokes.
  for (let i = 0; i < parsed.shapes.length; i++) {
    const shape = parsed.shapes[i];
    ctx.save();
    ctx.transform(shape.matrix[0], shape.matrix[1], shape.matrix[2], shape.matrix[3], shape.matrix[4], shape.matrix[5]);

    if (shape.fill !== "none") {
      ctx.fillStyle = shape.fill === "currentColor" ? strokeColor : shape.fill;
      ctx.fill(paths[i]);
    }

    if (shape.stroke !== "none" && strokeWidth > 0) {
      const localScale = matrixUniformScale(shape.matrix);
      ctx.strokeStyle = shape.stroke === "currentColor" ? strokeColor : shape.stroke;
      ctx.lineWidth = strokeWidth / (k * localScale);
      ctx.lineCap = shape.strokeLinecap ?? "round";
      ctx.lineJoin = shape.strokeLinejoin ?? "round";
      ctx.setLineDash(shape.strokeDasharray ? [...shape.strokeDasharray] : []);
      ctx.stroke(paths[i]);
    }

    ctx.restore();
  }

  ctx.restore();
}
