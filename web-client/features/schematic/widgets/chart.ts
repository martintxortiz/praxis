import { channelHistory } from "../../channels/history.ts";
import { formatTelemetry, telemetry } from "../../channels/telemetry.ts";
import { channelUnits } from "../../channels/units.ts";
import { choice, color, number } from "../model/fields.ts";
import { COLORS, LIMITS, type SizePreset } from "../model/style.ts";
import { textWidth } from "../model/text.ts";
import { cardMetrics, drawCard, scaled, titledCardFields } from "./card.ts";
import { defineWidget } from "./definition.ts";
import { CURVES, drawPlot } from "./plot.ts";
import { sourceFields, staleMs } from "./source.ts";

/** Brighter than the accent colour, which is too dark for a thin line on a card. */
const LINE_COLOR = "#6b9bff";
const SECOND = 1000;
const MINUTE = 60 * SECOND;
/** How far back a chart can go, in milliseconds. */
export const TIME_RANGES = {
  "10s": 10 * SECOND,
  "30s": 30 * SECOND,
  "1m": MINUTE,
  "5m": 5 * MINUTE,
  "15m": 15 * MINUTE,
  "1h": 60 * MINUTE,
} as const;
export type TimeRange = keyof typeof TIME_RANGES;

/** Line of the recent values of a telemetry channel, which moves along with the time. */
export const chartWidget = defineWidget({
  kind: "chart",
  name: "Chart",
  folder: "Telemetry",
  fields: {
    ...titledCardFields,
    width: number(360, LIMITS.widgetSize),
    height: number(200, LIMITS.widgetSize),
    ...sourceFields,
    timeRange: choice(Object.keys(TIME_RANGES) as TimeRange[], "1m"),
    lineColor: color(LINE_COLOR),
    lineWidth: number(2, LIMITS.lineWidth, 2),
    curve: choice(CURVES, "linear"),
  },

  contentSize: ({ width, height }) => ({ width, height }),
  minSize: minSizeOf,
  afterEdit(_, after) {
    const min = minSizeOf(after);
    return { width: Math.max(min.width, after.width), height: Math.max(min.height, after.height) };
  },

  draw(painter, w, rect) {
    drawCard(painter, w, rect);
    const m = cardMetrics(w.size);
    const { padX, titleSize } = m;
    const top = m.padY + (w.showLabel ? m.titleHeight : 0);
    if (w.showLabel) {
      const unit = channelUnits.get(w.channel);
      const value = `${formatTelemetry(w.channel ? telemetry.latest(w.channel) : null)}${unit && ` ${unit}`}`;
      const row = { x: rect.x + padX, y: rect.y + m.padY, width: Math.max(0, rect.width - padX * 2), size: titleSize };
      const titleWidth = Math.max(0, row.width - textWidth(value, titleSize) - m.gap);
      painter.text(w.label || w.channel || "Chart", { ...row, width: titleWidth, color: COLORS.title });
      painter.text(value, { ...row, color: COLORS.text, align: "right" });
    }

    const area = { x: rect.x, y: rect.y + top, width: rect.width, height: rect.height - top };
    const history = w.channel ? channelHistory.get(w.channel, TIME_RANGES[w.timeRange]) : undefined;
    if (history?.values.some((value) => value !== null)) {
      const { lineColor, lineWidth, curve } = w;
      // Samples of a long time range are further apart than they were measured, by almost two steps at most.
      const maxGap = Math.max(staleMs(w), history.step * 2);
      drawPlot(painter, w.id, history, area, { lineColor, lineWidth, curve, maxGap, padX, fontSize: scaled(10, w.size) });
    } else {
      const y = area.y + (area.height - titleSize) / 2;
      painter.text(w.channel ? "No data" : "No channel", { ...area, y, size: titleSize, color: COLORS.muted, align: "center" });
    }
  },
});

function minSizeOf({ size }: { readonly size: SizePreset }) {
  return { width: scaled(160, size), height: scaled(96, size) };
}
