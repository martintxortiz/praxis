import { STALE_MS } from "../../channels/live.ts";
import { shown } from "../../channels/shown.ts";
import { number, text } from "../model/fields.ts";
import { LIMITS } from "../model/style.ts";
import { fixedSpan, isOpen } from "./chart-time.ts";
import type { Widget } from "./registry.ts";

export const sourceFields = {
  channel: text(),
  staleAfter: number(STALE_MS / 1000, LIMITS.staleAfter, 1),
};

export interface Source {
  readonly channel: string;
  readonly name?: string;
  readonly staleAfter: number;
}

export const staleMs = ({ staleAfter }: Source) => staleAfter * 1000;

export function sourcesOf(widget: Widget): readonly Source[] {
  const sources = widget.kind === "chart" ? widget.curves : "channel" in widget ? [widget] : [];
  return sources.filter(({ channel }) => channel !== "");
}

// A chart of a time that is over cannot get stale.
export function hasStaleSource(widget: Widget): boolean {
  const span = widget.kind === "chart" ? fixedSpan(widget) : null;
  return (!span || isOpen(span)) && sourcesOf(widget).some(isStale);
}

export const isStale = (source: Source) => source.channel !== "" && shown.isStale(source.channel, staleMs(source));
