import { STALE_MS } from "../../channels/live.ts";
import { telemetry } from "../../channels/telemetry.ts";
import { number, text } from "../model/fields.ts";
import { LIMITS } from "../model/style.ts";

/** What all widgets that read a channel have in common. */
export const sourceFields = {
  channel: text(),
  /** Seconds without a new value after which the widget is marked as stale. Longer for channels that are slow on purpose. */
  staleAfter: number(STALE_MS / 1000, LIMITS.staleAfter, 1),
};

export interface Source {
  readonly channel: string;
  readonly staleAfter: number;
}

export const staleMs = ({ staleAfter }: Source) => staleAfter * 1000;

/** Whether the widget shows a value that is not being updated anymore. */
export const isStale = (source: Source) => telemetry.isStale(source.channel, staleMs(source));
