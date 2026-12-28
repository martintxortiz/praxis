import { choice, text } from "../model/fields.ts";
import type { Point, Rect } from "../model/geometry.ts";
import { canvasColors } from "../model/style.ts";
import { textWidth } from "../model/text.ts";
import { cardFields, cardFill, cardMetrics, drawCard, keepAboveMinimum } from "./card.ts";
import { defineWidget } from "./definition.ts";

const LABEL_DIRECTIONS = ["left", "center", "right"] as const;
type Direction = (typeof LABEL_DIRECTIONS)[number];

const POINT_DEPTH = 0.4;
const MAX_POINT_DEPTH = 0.35;

/** Free text on a card, optionally shaped as an arrow pointing left or right. */
export const labelWidget = defineWidget({
  kind: "label",
  name: "Label",
  folder: "Shapes",
  fields: { ...cardFields, label: text("Label"), direction: choice(LABEL_DIRECTIONS, "center") },

  contentSize(w) {
    const { textSize, padX, compact } = cardMetrics(w.size);
    const height = w.height ?? compact.height;
    const pad = padding(w.direction, height * POINT_DEPTH, padX);
    const width = Math.ceil(textWidth(w.label, textSize)) + 2 + pad.left + pad.right;
    return { width: Math.max(compact.width, width), height };
  },

  minSize: (w) => cardMetrics(w.size).compact,
  afterEdit: (before, after) => keepAboveMinimum(before, after, cardMetrics(after.size).compact),
  portRadius: (w) => (w.direction === "center" ? w.borderRadius : 0),

  draw(painter, w, rect) {
    if (w.direction === "center") {
      drawCard(painter, w, rect);
    } else {
      const outline = arrowOutline(rect, w.direction);
      painter.polygon(outline, cardFill(w.fillColor));
      if (w.strokeWidth > 0) {
        // Clip to the shape and double the width, so the border stays inside the edge.
        painter.ctx.save();
        painter.tracePolygon(outline);
        painter.ctx.clip();
        painter.stroke(w.strokeWidth * 2, w.strokeColor);
        painter.ctx.restore();
      }
    }
    const { textSize, textHeight, padX } = cardMetrics(w.size);
    const pad = padding(w.direction, pointDepth(rect), padX);
    painter.text(w.label, {
      x: rect.x + pad.left,
      y: rect.y + (rect.height - textHeight) / 2,
      width: rect.width - pad.left - pad.right,
      size: textSize,
      color: canvasColors().text,
      align: "center",
    });
  },
});

const pointDepth = (r: Rect) => Math.min(r.height * POINT_DEPTH, r.width * MAX_POINT_DEPTH);

/** Text padding. Arrow shapes need more room on the notched side than on the pointed one. */
function padding(direction: Direction, depth: number, padX: number) {
  if (direction === "center") return { left: padX, right: padX };
  const pad = Math.max(4, Math.round(padX * 0.75));
  const notch = Math.round(depth + pad);
  const point = Math.round(depth * 0.5 + pad);
  return direction === "right" ? { left: notch, right: point } : { left: point, right: notch };
}

function arrowOutline(r: Rect, direction: Direction): Point[] {
  const depth = pointDepth(r);
  const right = r.x + r.width,
    bottom = r.y + r.height,
    middle = r.y + r.height / 2;
  return direction === "right"
    ? [
        { x: r.x, y: r.y },
        { x: right - depth, y: r.y },
        { x: right, y: middle },
        { x: right - depth, y: bottom },
        { x: r.x, y: bottom },
        { x: r.x + depth, y: middle },
      ]
    : [
        { x: r.x + depth, y: r.y },
        { x: right, y: r.y },
        { x: right - depth, y: middle },
        { x: right, y: bottom },
        { x: r.x + depth, y: bottom },
        { x: r.x, y: middle },
      ];
}
