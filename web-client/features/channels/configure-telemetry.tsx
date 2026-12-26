"use client";

import { useEffect } from "react";
import { telemetry } from "./telemetry";
import { liveUrl } from "./ws-url";

/** Connects the live values. In the browser, because only that knows which address the user opened. */
export function ConfigureTelemetry({ urls }: { urls: readonly string[] }) {
  useEffect(() => telemetry.setUrl(liveUrl(urls, window.location)), [urls]);
  return null;
}
