import { randomId } from "@/lib/values";
import { closeToast, showToast } from "@/components/ui/toast";
import { formatCommandValue, outcomeToasts, problemToastId, sendCommand } from "@/features/channels/commands";
import { timeline } from "@/features/timeline/timeline";
import type { CommandRequest } from "./widgets/command";

const inFlight = new Set<string>();

export async function sendFromSchematic({ command, value }: CommandRequest, send = sendCommand) {
  if (!command) return showToast({ type: "info", text: "This control has no command yet. Choose one in edit mode." });
  if (!timeline.isLive) return showToast({ type: "warning", title: command, text: "Not sent, because this page shows the past. Go live to send commands." });
  if (value === null) return showToast({ type: "warning", title: command, text: "Not sent, because the current state is unknown or stale." });
  if (inFlight.has(command)) return;
  inFlight.add(command);
  const id = randomId();
  closeToast(problemToastId(command));
  showToast({ id, type: "loading", text: `Sending ${command} ${formatCommandValue(value)}…` });
  try {
    const { success, problem } = outcomeToasts(command, value, await send(command, value));
    if (success) showToast({ ...success, id });
    else closeToast(id);
    if (problem) showToast(problem);
  } finally {
    inFlight.delete(command);
  }
}
