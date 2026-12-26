import { clamp } from "../../../lib/values.ts";
import { centerOf, type Point, type Rect, type Size } from "../model/geometry.ts";

/** Which part of the canvas is on screen: `x` and `y` are the screen position of the canvas origin. */
export interface Viewport extends Point {
  /** Screen pixels per canvas unit. */
  readonly scale: number;
}

const MIN_SCALE = 0.05;
const MAX_SCALE = 5;

export const toCanvas = (viewport: Viewport, screen: Point): Point => ({
  x: (screen.x - viewport.x) / viewport.scale,
  y: (screen.y - viewport.y) / viewport.scale,
});

/** The visible area in canvas units, extended by `margin` screen pixels. */
export const visibleArea = ({ x, y, scale }: Viewport, { width, height }: Size, margin = 0): Rect => ({
  x: (-x - margin) / scale,
  y: (-y - margin) / scale,
  width: (width + margin * 2) / scale,
  height: (height + margin * 2) / scale,
});

/** Zooms while keeping the canvas point under `center` in place. */
export function zoomBy(viewport: Viewport, factor: number, center: Point): Viewport {
  const scale = clamp(viewport.scale * factor, MIN_SCALE, MAX_SCALE);
  const ratio = scale / viewport.scale;
  return { x: center.x - (center.x - viewport.x) * ratio, y: center.y - (center.y - viewport.y) * ratio, scale };
}

export function resetZoom(viewport: Viewport, { width, height }: Size): Viewport {
  const { x, y } = zoomBy(viewport, 1 / viewport.scale, { x: width / 2, y: height / 2 });
  return { x: Math.round(x), y: Math.round(y), scale: 1 };
}

/** Moves the view so that `point` is in the middle, without zooming. */
export const centerOn = ({ scale }: Viewport, { width, height }: Size, point: Point): Viewport => ({
  x: Math.round(width / 2 - point.x * scale),
  y: Math.round(height / 2 - point.y * scale),
  scale,
});

/** Centres `bounds` on screen, zoomed so that it fits with some padding. */
export function fitTo(bounds: Rect, { width, height }: Size, { padding, maxScale }: { padding: number; maxScale: number }): Viewport {
  const fitted = Math.min((width - padding * 2) / Math.max(1, bounds.width), (height - padding * 2) / Math.max(1, bounds.height));
  const scale = clamp(fitted, MIN_SCALE, maxScale);
  return centerOn({ x: 0, y: 0, scale }, { width, height }, centerOf(bounds));
}

/** Wheel zooms at the pointer; Shift + wheel scrolls up and down, Ctrl + wheel scrolls sideways. */
export function applyWheel(viewport: Viewport, wheel: WheelEvent, pointer: Point): Viewport {
  const lineHeight = wheel.deltaMode === WheelEvent.DOM_DELTA_LINE ? 32 : wheel.deltaMode === WheelEvent.DOM_DELTA_PAGE ? 400 : 1;
  if (wheel.shiftKey || wheel.ctrlKey || wheel.metaKey) {
    const delta = (Math.abs(wheel.deltaY) >= Math.abs(wheel.deltaX) ? wheel.deltaY : wheel.deltaX) * lineHeight;
    return wheel.shiftKey ? { ...viewport, y: viewport.y - delta } : { ...viewport, x: viewport.x - delta };
  }
  return zoomBy(viewport, Math.exp(-clamp(wheel.deltaY * lineHeight, -300, 300) * 0.0009), pointer);
}
