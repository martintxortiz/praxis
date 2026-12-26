"use client";

import { useEffect } from "react";
import { closeToast, showToast } from "@/components/ui/toast";
import { channelHistory } from "@/features/channels/history";
import { telemetry } from "@/features/channels/telemetry";

const CONNECTION_ID = "live-connection";

/** Tells the user when live values stop or recorded values are missing because of a problem. Renders nothing. */
export function TelemetryToasts() {
  useEffect(() => {
    // It tries to reconnect every second, which must not bring back a toast that the user closed.
    let isLost = false;
    return telemetry.onStateChange(() => {
      const state = telemetry.state();
      if (state === "disconnected" && !isLost) {
        isLost = true;
        const text = "No live connection to the Praxis API. Values are not updated until it is back.";
        showToast({ id: CONNECTION_ID, type: "error", text, stays: true });
      } else if (state === "connected" && isLost) {
        isLost = false;
        closeToast(CONNECTION_ID);
      }
    });
  }, []);
  useEffect(
    () => channelHistory.onFailure(() => showToast({ type: "warning", text: "Couldn’t load recorded values. Charts may only show new ones." })),
    [],
  );
  return null;
}
