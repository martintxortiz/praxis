import "server-only";
import { connection } from "next/server";
import { ConfigureTelemetry } from "./configure-telemetry";
import { configuredUrls } from "./ws-url";

/** Reads the address of the API when a page is requested, so that changing it does not need a new build. */
export async function LiveTelemetryConfig() {
  await connection();
  return <ConfigureTelemetry urls={configuredUrls(process.env)} />;
}
