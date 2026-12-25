import { alphaOf } from "../../../lib/color.ts";
import { color, flag, number } from "../model/fields.ts";
import { growRect, pointInRect, type Point, type Rect } from "../model/geometry.ts";
import { COLORS, CORNER_RADIUS, LIMITS } from "../model/style.ts";
import { labelFields, outsideLabel } from "./outside-label.ts";
import { defineWidget } from "./definition.ts";

const MIN_SIDE = LIMITS.widgetSize[0];

/** Plain rectangle for tanks and enclosures. Without a fill, clicks pass through its middle to what is behind. */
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
  },

  contentSize: ({ width, height }) => ({ width, height }),
  minSize: () => ({ width: MIN_SIDE, height: MIN_SIDE }),

  draw(painter, w, rect) {
    if (w.fillColor) painter.fillRect(rect, w.borderRadius, w.fillColor);
    painter.strokeRect(rect, w.borderRadius, w.strokeWidth, w.strokeColor);
  },
  outsideLabel,
});

/** True when `point` is inside an unfilled box, away from its border. */
export const isInsideHollowBox = (
  box: { readonly fillColor: string | null; readonly strokeWidth: number },
  rect: Rect,
  point: Point,
  borderTolerance: number,
) => alphaOf(box.fillColor) === 0 && pointInRect(point, growRect(rect, -Math.max(borderTolerance, box.strokeWidth)));
