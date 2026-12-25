import { createLiveSource } from "./live.ts";

export type TelemetryValue = number | string | boolean | null;

/** Where live channel values come from. Anything with this shape can replace the API below. */
export interface TelemetrySource {
  /** Calls `listener` whenever the channel has a new value. Returns the function that stops it. */
  subscribe(channel: string, listener: () => void): () => void;
  latest(channel: string): TelemetryValue | undefined;
}

/** The browser reads live values straight from the API, so this address has to be reachable from the browser. */
export const telemetry = createLiveSource(process.env.NEXT_PUBLIC_PRAXIS_WS_URL || "ws://127.0.0.1:8000/api/v1/ws/live");

export function formatTelemetry(value: TelemetryValue | undefined, precision = 1): string {
  if (value === null || value === undefined || (typeof value === "number" && !Number.isFinite(value))) return "--";
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "string") return value;
  const text = value.toFixed(precision);
  return Number(text) === 0 ? text.replace("-", "") : text; // Never "-0.0".
}
