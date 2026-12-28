import { STALE_MS } from "../../channels/live.ts";
import { telemetry } from "../../channels/telemetry.ts";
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

export const isStale = (source: Source) => telemetry.isStale(source.channel, staleMs(source));
