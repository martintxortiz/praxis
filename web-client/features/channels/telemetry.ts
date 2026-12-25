import { createLiveSource } from "./live.ts";

export type TelemetryValue = number | string | boolean | null;

/** Where live channel values come from. Anything with this shape can replace the API below. */
export interface TelemetrySource {
  /** Calls `listener` whenever the channel has a new value. Returns the function that stops it. */
  subscribe(channel: string, listener: () => void): () => void;
  latest(channel: string): TelemetryValue | undefined;
  /** When the latest value was measured, in Unix milliseconds by the clock of the device. */
  time(channel: string): number | undefined;
}

/** The browser reads live values straight from the API; the address is configured at runtime by the dashboard layout. */
export const telemetry = createLiveSource();

export function formatTelemetry(value: TelemetryValue | undefined, precision = 1): string {
  if (value === null || value === undefined || (typeof value === "number" && !Number.isFinite(value))) return "--";
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "string") return value;
  const text = value.toFixed(precision);
  return Number(text) === 0 ? text.replace("-", "") : text; // Never "-0.0".
}
