import "server-only";
import { connection } from "next/server";
import { ConfigureTelemetry } from "./configure-telemetry";
import { collectServerWsCandidates } from "./ws-url";

/** Reads live WebSocket endpoint configuration at request time so container env vars take effect without rebuilding. */
export async function LiveTelemetryConfig() {
  await connection();
  const candidates = collectServerWsCandidates(process.env, process.env.NEXT_PUBLIC_PRAXIS_WS_URL);
  return <ConfigureTelemetry candidates={candidates} />;
}
