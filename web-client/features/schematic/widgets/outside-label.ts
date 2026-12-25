import { choice, number, text } from "../model/fields.ts";
import { SIDES, type Rect, type Side } from "../model/geometry.ts";
import { LIMITS } from "../model/style.ts";
import { layoutBadge, type Badge } from "./painter.ts";

/** What boxes and symbols have in common: a shape with its label outside, next to it. */

const DEFAULT_LABEL_SIZE = 14;
const GAP = 12;

export const labelFields = {
  label: text(),
  labelPosition: choice(SIDES, "bottom"),
  labelSize: number(DEFAULT_LABEL_SIZE, LIMITS.labelSize),
};

export function outsideLabel(
  w: { readonly label: string; readonly showLabel: boolean; readonly labelPosition: Side; readonly labelSize: number },
  rect: Rect,
): Badge | null {
  if (!w.showLabel) return null;
  return layoutBadge(w.label, w.labelSize, { fontSize: DEFAULT_LABEL_SIZE, lineHeight: 16, padX: 10, padY: 5 }, (width, height) => {
    const centered = { x: rect.x + (rect.width - width) / 2, y: rect.y + (rect.height - height) / 2 };
    switch (w.labelPosition) {
      case "top":
        return { ...centered, y: rect.y - GAP - height };
      case "bottom":
        return { ...centered, y: rect.y + rect.height + GAP };
      case "left":
        return { ...centered, x: rect.x - GAP - width };
      case "right":
        return { ...centered, x: rect.x + rect.width + GAP };
    }
  });
}
