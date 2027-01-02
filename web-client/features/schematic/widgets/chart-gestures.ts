import { timeline } from "../../timeline/timeline.ts";
import { CLICK_TOLERANCE, screenDistance, trackDrag } from "../canvas/drag.ts";
import { wheelZoomFactor } from "../../../lib/values.ts";
import type { Point } from "../model/geometry.ts";
import type { ChartTime, TimedChart } from "./chart-time.ts";

interface ChartDrag {
  readonly move: (to: Point) => void;
  readonly drop?: () => void;
  readonly cancel: () => void;
}

const isPlain = (e: KeyboardEvent) => !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && !e.repeat;

// What the mouse and the keys do in a chart. A drag and the wheel only move the chart, and a click chooses the moment that everything shows.
export class ChartGestures {
  private readonly chartTime: ChartTime;
  private hasDragged = false;
  private stopDrag: (() => void) | null = null;
  // The first click of a double click must not change the shown moment.
  private undoSeek: (() => void) | null = null;

  constructor(chartTime: ChartTime) {
    this.chartTime = chartTime;
  }

  stop() {
    this.stopDrag?.();
    this.stopDrag = null;
  }

  press(w: TimedChart, start: MouseEvent, point: Point) {
    this.stop();
    this.hasDragged = false;
    if (start.detail <= 1) this.undoSeek = null;
    if (start.button !== 0) return;
    this.chartTime.stopMeasuring();
    const drag = this.dragOf(w, start, point);
    if (!drag) return;
    const stop = trackDrag(start, {
      move: (pointer) => {
        this.hasDragged ||= screenDistance(start, pointer) > CLICK_TOLERANCE;
        if (this.hasDragged) drag.move({ x: point.x + pointer.clientX - start.clientX, y: point.y + pointer.clientY - start.clientY });
      },
      drop: () => {
        this.stop();
        if (this.hasDragged) drag.drop?.();
      },
      cancel: () => {
        this.stop();
        if (this.hasDragged) drag.cancel();
      },
    });
    this.stopDrag = stop;
  }

  private dragOf(w: TimedChart, { shiftKey }: MouseEvent, point: Point): ChartDrag | null {
    const { chartTime } = this;
    const tool = chartTime.toolOf(w.id);
    if (tool === "zoom") return chartTime.zoomToBox(w, point);
    if (tool !== "inspect" && !shiftKey) return chartTime.pan(w, point);
    const measure = chartTime.measure(w.id, point);
    return measure && { move: ({ x }) => measure(x), cancel: () => chartTime.stopMeasuring() };
  }

  click(w: TimedChart, point: Point, count: number) {
    if (this.hasDragged || count > 1 || this.chartTime.toolOf(w.id)) return;
    const { at } = timeline;
    this.undoSeek = () => (at === null ? timeline.goLive() : timeline.goTo(at));
    this.chartTime.seek(w.id, point);
  }

  doubleClick(w: TimedChart) {
    if (this.hasDragged) return;
    this.undoSeek?.();
    this.chartTime.reset(w);
  }

  // The wheel zooms the time. Over the values, or with Shift, it zooms the values.
  wheel(w: TimedChart, e: WheelEvent, point: Point) {
    const { chartTime } = this;
    const part = chartTime.partAt(w.id, point);
    if (!part) return;
    e.preventDefault();
    const factor = wheelZoomFactor(e);
    const isBoth = e.shiftKey && e.altKey;
    if (isBoth || (part === "values" && !e.altKey) || e.shiftKey) chartTime.zoomValues(w, point, factor);
    if (isBoth || (part !== "values" && !e.shiftKey) || e.altKey) chartTime.zoom(w, point, factor);
  }

  // The keys work on the chart under the pointer.
  shortcut(w: TimedChart, e: KeyboardEvent): (() => void) | undefined {
    if (!isPlain(e)) return undefined;
    const key = e.key.toLowerCase();
    if (key === "r") return () => this.chartTime.reset(w);
    if (key === "z") return () => this.toggleTool(w, "zoom");
    return undefined;
  }

  toggleTool({ id }: TimedChart, kind: "inspect" | "zoom") {
    this.chartTime.useTool(this.chartTime.toolOf(id) === kind ? null : { id, kind });
  }
}
