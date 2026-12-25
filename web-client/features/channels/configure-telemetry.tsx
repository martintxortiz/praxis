"use client";

import { useEffect } from "react";
import { telemetry } from "./telemetry";
import { resolveLiveWsUrl, type ServerWsCandidate } from "./ws-url";

/** Applies the runtime live telemetry URL resolved from server env and the browser's own origin. */
export function ConfigureTelemetry({ candidates }: { readonly candidates: readonly ServerWsCandidate[] }) {
  useEffect(() => {
    const url = resolveLiveWsUrl({
      candidates,
      requestHost: window.location.host,
      requestProtocol: window.location.protocol,
    });
    telemetry.setUrl(url);
  }, [candidates]);
  return null;
}
