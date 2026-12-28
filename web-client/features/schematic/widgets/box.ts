import { alphaOf } from "../../../lib/color.ts";
import { clamp, isFiniteNumber } from "../../../lib/values.ts";
import { formatTelemetry, telemetry } from "../../channels/telemetry.ts";
import { color, flag, number } from "../model/fields.ts";
import { growRect, pointInRect, type Point, type Rect } from "../model/geometry.ts";
import { COLORS, CORNER_RADIUS, LIMITS, canvasColors } from "../model/style.ts";
import { labelFields, outsideLabel } from "./outside-label.ts";
import { defineWidget } from "./definition.ts";
import { sourceFields } from "./source.ts";

const MIN_SIDE = LIMITS.widgetSize[0];
const NO_VALUE_SIZE = 14;

/** Plain rectangle for tanks and enclosures. With a channel it shows a level, on top of its fill. Without a fill, clicks pass through its middle to what is behind. */
export const boxWidget = defineWidget({
  kind: "box",
  name: "Box",
  folder: "Shapes",
  fields: {
    ...labelFields,
    showLabel: flag(false),
    width: number(120, LIMITS.widgetSize),
    height: number(160, LIMITS.widgetSize),
    fillColor: color(null),
    strokeColor: color(COLORS.line),
    strokeWidth: number(2, LIMITS.strokeWidth, 2),
    borderRadius: number(CORNER_RADIUS, LIMITS.borderRadius, 2),
    ...sourceFields,
    levelColor: color(COLORS.accent),
    /** Channel values at which the box is empty and full. */
    minValue: number(0, LIMITS.channelValue, 6),
    maxValue: number(100, LIMITS.channelValue, 6),
  },

  contentSize: ({ width, height }) => ({ width, height }),
  minSize: () => ({ width: MIN_SIDE, height: MIN_SIDE }),

  draw(painter, w, rect) {
    if (w.fillColor) painter.fillRect(rect, w.borderRadius, w.fillColor);
    const level = w.channel ? levelOf(telemetry.latest(w.channel), w.minValue, w.maxValue) : 0;
    if (level) {
      // Measured between the borders, so that a thick border does not hide the last bit.
      const height = w.strokeWidth + Math.max(0, rect.height - w.strokeWidth * 2) * level;
      const { ctx } = painter;
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(rect.x, rect.y, rect.width, rect.height, w.borderRadius);
      ctx.clip();
      ctx.fillStyle = w.levelColor;
      ctx.fillRect(rect.x, rect.y + rect.height - height, rect.width, height);
      ctx.restore();
    }
    painter.strokeRect(rect, w.borderRadius, w.strokeWidth, w.strokeColor);
    if (level === null) {
      const y = rect.y + (rect.height - NO_VALUE_SIZE) / 2;
      painter.text(formatTelemetry(null), { x: rect.x, y, width: rect.width, size: NO_VALUE_SIZE, color: canvasColors().muted, align: "center" });
    }
  },
  outsideLabel,
});

/** How full a box is, from 0 to 1. Null without a usable value, which must not look like an empty tank. */
export function levelOf(value: unknown, min: number, max: number): number | null {
  if (!isFiniteNumber(value) || min === max) return null;
  return clamp((value - min) / (max - min), 0, 1);
}

/** True when `point` is inside an unfilled box, away from its border. */
export const isInsideHollowBox = (
  box: { readonly fillColor: string | null; readonly strokeWidth: number },
  rect: Rect,
  point: Point,
  borderTolerance: number,
) => alphaOf(box.fillColor) === 0 && pointInRect(point, growRect(rect, -Math.max(borderTolerance, box.strokeWidth)));
