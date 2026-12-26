import { createLiveSource } from "./live.ts";

export type TelemetryValue = number | string | boolean | null;

/** The browser reads live values straight from the API; the address is configured at runtime by the dashboard layout. */
export const telemetry = createLiveSource();

export function formatTelemetry(value: TelemetryValue | undefined, precision = 1): string {
  if (value === null || value === undefined || (typeof value === "number" && !Number.isFinite(value))) return "--";
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (typeof value === "string") return value;
  const text = value.toFixed(precision);
  return Number(text) === 0 ? text.replace("-", "") : text; // Never "-0.0".
}
