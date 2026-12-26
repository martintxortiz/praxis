import { createLiveSource } from "./live.ts";

export type TelemetryValue = number | string | boolean | null;

/** Live values come from the address of the page, see `rewrites` in `next.config.ts`. The server has no page, so it never connects. */
export const telemetry = createLiveSource(typeof location === "undefined" ? "" : `${location.origin.replace(/^http/, "ws")}/api/v1/ws/live`);

export function formatTelemetry(value: TelemetryValue | undefined, precision = 1): string {
  if (value === null || value === undefined || (typeof value === "number" && !Number.isFinite(value))) return "--";
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "string") return value;
  const text = value.toFixed(precision);
  return Number(text) === 0 ? text.replace("-", "") : text; // Never "-0.0".
}
