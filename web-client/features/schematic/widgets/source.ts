import { STALE_MS } from "../../channels/live.ts";
import { shown } from "../../channels/shown.ts";
import { number, text } from "../model/fields.ts";
import { LIMITS } from "../model/style.ts";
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

// A chart has no ring. Its line stops, and its legend shows the stale values in red.
export const hasStaleRing = (widget: Widget) => widget.kind !== "chart" && sourcesOf(widget).some(isStale);

export const isStale = (source: Source) => source.channel !== "" && shown.isStale(source.channel, staleMs(source));
