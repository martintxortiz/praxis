import { closeToast, showToast } from "@/components/ui/toast";
import { channelHistory } from "@/features/channels/history";
import { telemetry } from "@/features/channels/telemetry";
import { request } from "@/features/nodes/api";

const CONNECTION_ID = "live-connection";

export function announceTelemetryProblems() {
  let isLost = false;
  telemetry.onStateChange(() => {
    const state = telemetry.state();
    if (state === "disconnected") void request("/session");
    if (state === "disconnected" && !isLost) {
      isLost = true;
      const text = "No live connection to the Praxis API. Values are not updated until it is back.";
      showToast({ id: CONNECTION_ID, type: "error", text, stays: true });
    } else if (state === "connected" && isLost) {
      isLost = false;
      closeToast(CONNECTION_ID);
    }
  });
  channelHistory.onFailure(() => showToast({ type: "warning", text: "Couldn’t load recorded values. Charts may only show new ones." }));
}
