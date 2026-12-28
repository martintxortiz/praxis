import type { FieldSet } from "../model/fields.ts";
import type { Rect } from "../model/geometry.ts";
import { boxWidget } from "./box.ts";
import { buttonWidget } from "./button.ts";
import { channelWidget } from "./channel.ts";
import { chartWidget } from "./chart.ts";
import type { WidgetDefinition, WidgetOf } from "./definition.ts";
import { labelWidget } from "./label.ts";
import { sequenceWidget } from "./sequence.ts";
import { symbolWidget } from "./symbol.ts";
import { toggleWidget } from "./toggle.ts";

export const WIDGETS = {
  box: boxWidget,
  label: labelWidget,
  channel: channelWidget,
  chart: chartWidget,
  toggle: toggleWidget,
  button: buttonWidget,
  sequence: sequenceWidget,
  symbol: symbolWidget,
} as const;

export type WidgetKind = keyof typeof WIDGETS;
export type Widget = WidgetOf<(typeof WIDGETS)[WidgetKind]>;

export const TILE_KINDS: readonly WidgetKind[] = ["chart"];

export const isWidgetKind = (kind: unknown): kind is WidgetKind => typeof kind === "string" && Object.hasOwn(WIDGETS, kind);

export const definitionOf = (kind: WidgetKind) => WIDGETS[kind] as unknown as WidgetDefinition<WidgetKind, FieldSet>;

export function rectOf(widget: Widget): Rect {
  const { x, y, width, height } = widget;
  if (width !== undefined && height !== undefined) return { x, y, width, height };
  const content = definitionOf(widget.kind).contentSize(widget);
  return { x, y, width: width ?? content.width, height: height ?? content.height };
}
