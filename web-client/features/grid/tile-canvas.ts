import { controlsOf, type Control } from "@/features/schematic/canvas/pick";
import { drawStaleRing } from "@/features/schematic/canvas/draw";
import { growRect, pointInRect, type Point, type Rect } from "@/features/schematic/model/geometry";
import { canvasColors } from "@/features/schematic/model/style";
import type { ChartTime } from "@/features/schematic/widgets/chart-time";
import { Painter } from "@/features/schematic/widgets/painter";
import { definitionOf, type Widget } from "@/features/schematic/widgets/registry";
import { hasStaleSource } from "@/features/schematic/widgets/source";

const RING_ROOM = 6;

export class TileCanvas {
  readonly canvas: HTMLCanvasElement;
  pointer: Point | null = null;
  focused: Rect | null = null;
  private rect: Rect = { x: 0, y: 0, width: 0, height: 0 };
  private readonly observer: ResizeObserver;

  constructor(canvas: HTMLCanvasElement, redraw: () => void) {
    this.canvas = canvas;
    this.observer = new ResizeObserver(() => {
      this.rect = { x: 0, y: 0, width: canvas.clientWidth, height: canvas.clientHeight };
      redraw();
    });
    this.observer.observe(canvas);
  }

  stop() {
    this.observer.disconnect();
  }

  draw(widget: Widget, isEditing: boolean, chartTime: ChartTime, marksStale = true) {
    const { canvas, rect } = this;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx || rect.width === 0 || rect.height === 0) return;
    const pixelRatio = window.devicePixelRatio || 1;
    const width = Math.round(rect.width * pixelRatio),
      height = Math.round(rect.height * pixelRatio);
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    const colors = canvasColors();
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    ctx.fillStyle = colors.surface;
    ctx.fillRect(0, 0, rect.width, rect.height);

    const painter = new Painter(ctx, 1, rect, isEditing ? null : this.pointer, chartTime);
    const tile = "borderRadius" in widget ? { ...widget, borderRadius: 0 } : widget;
    definitionOf(widget.kind).draw(painter, tile, rect);
    if (marksStale && hasStaleSource(widget)) drawStaleRing(painter, growRect(rect, -RING_ROOM), 0);
    if (this.focused) painter.focusRing(this.focused);
  }

  controlsOf(widget: Widget): readonly Control[] {
    return controlsOf({ widget, rect: this.rect });
  }

  controlAt(widget: Widget, point: Point): Control | undefined {
    return this.controlsOf(widget).find(({ rect }) => pointInRect(point, rect));
  }
}
