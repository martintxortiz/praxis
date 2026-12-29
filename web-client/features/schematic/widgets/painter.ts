import { rectsIntersect, type Point, type Rect } from "../model/geometry.ts";
import { CORNER_RADIUS, canvasColors } from "../model/style.ts";
import type { ChartTime } from "./chart-time.ts";
import { fontMetrics, fontOf, textWidth, truncate } from "../model/text.ts";

const MIN_TEXT_PX = 2.5;
const FOCUS = { width: 1.5, color: "#6b9bff" };

type TextAlign = "left" | "center" | "right";

export class Painter {
  readonly ctx: CanvasRenderingContext2D;
  readonly scale: number;
  readonly view: Rect;
  readonly pointer: Point | null;
  readonly chartTime: ChartTime;

  constructor(ctx: CanvasRenderingContext2D, scale: number, view: Rect, pointer: Point | null, chartTime: ChartTime) {
    this.ctx = ctx;
    this.scale = scale;
    this.view = view;
    this.pointer = pointer;
    this.chartTime = chartTime;
  }

  isVisible(rect: Rect) {
    return rectsIntersect(rect, this.view);
  }

  fillRect(r: Rect, radius: number, color: string) {
    this.ctx.fillStyle = color;
    this.ctx.beginPath();
    this.ctx.roundRect(r.x, r.y, r.width, r.height, radius);
    this.ctx.fill();
  }

  strokeRect(r: Rect, radius: number, width: number, color: string) {
    if (width <= 0) return;
    if (r.width <= width || r.height <= width) {
      this.fillRect(r, radius, color);
      return;
    }
    this.ctx.beginPath();
    this.ctx.roundRect(r.x + width / 2, r.y + width / 2, r.width - width, r.height - width, Math.max(0, radius - width / 2));
    this.stroke(width, color);
  }

  stroke(width: number, color: string) {
    this.ctx.setLineDash([]);
    this.ctx.strokeStyle = color;
    this.ctx.lineWidth = width;
    this.ctx.stroke();
  }

  focusRing(rect: Rect) {
    this.strokeRect(rect, 0, FOCUS.width / this.scale, FOCUS.color);
  }

  polygon(points: readonly Point[], color: string) {
    this.tracePolygon(points);
    this.ctx.fillStyle = color;
    this.ctx.fill();
  }

  tracePolygon(points: readonly Point[]) {
    this.ctx.beginPath();
    for (const p of points) this.ctx.lineTo(p.x, p.y);
    this.ctx.closePath();
  }

  dot(center: Point, radius: number, color: string) {
    this.ctx.beginPath();
    this.ctx.arc(center.x, center.y, radius, 0, Math.PI * 2);
    this.ctx.fillStyle = color;
    this.ctx.fill();
  }

  canRead(fontSize: number) {
    return fontSize * this.scale >= MIN_TEXT_PX;
  }

  text(
    text: string,
    { x, y, width, size, color, align = "left" }: { x: number; y: number; width: number; size: number; color: string; align?: TextAlign },
  ) {
    if (!this.canRead(size)) return;
    const shown = truncate(text, width, size);
    if (!shown) return;
    const room = Math.max(0, width - textWidth(shown, size));
    this.ctx.font = fontOf(size);
    this.ctx.fillStyle = color;
    this.ctx.fillText(shown, x + (align === "center" ? room / 2 : align === "right" ? room : 0), y + fontMetrics(size).baseline);
  }

  badge(badge: Badge, isSelected = false) {
    if (!this.isVisible(badge)) return;
    const colors = canvasColors();
    this.fillRect(badge, CORNER_RADIUS, colors.card);
    if (isSelected) this.strokeRect(badge, CORNER_RADIUS, 1 / this.scale, colors.accent);
    this.text(badge.text, { x: badge.x + badge.padX, y: badge.y + badge.padY, width: badge.width, size: badge.fontSize, color: colors.title });
  }
}

export interface Badge extends Rect {
  readonly text: string;
  readonly fontSize: number;
  readonly padX: number;
  readonly padY: number;
}

export function layoutBadge(
  rawText: string,
  fontSize: number,
  base: { fontSize: number; lineHeight: number; padX: number; padY: number },
  place: (width: number, height: number) => Point,
): Badge | null {
  const text = rawText.trim();
  if (!text) return null;
  const scale = fontSize / base.fontSize;
  const padX = Math.max(4, Math.round(base.padX * scale));
  const padY = Math.max(2, Math.round(base.padY * scale));
  const width = Math.ceil(textWidth(text, fontSize)) + padX * 2;
  const height = Math.round(base.lineHeight * scale) + padY * 2;
  return { ...place(width, height), width, height, text, fontSize, padX, padY };
}
