import { closeToast, showToast } from "@/components/ui/toast";
import { outcomeToasts, problemToastId, sendCommand } from "@/features/channels/commands";
import { formatTelemetry } from "@/features/channels/telemetry";
import type { CommandRequest } from "./widgets/command";

/** Sends what was pressed on a schematic. What the hardware did only shows in the state channel. */
export async function sendFromSchematic({ command, value }: CommandRequest) {
  if (!command) return showToast({ type: "info", text: "This control has no command yet. Choose one in edit mode." });
  if (value === null) return showToast({ type: "warning", text: `${command}: nothing was sent, because the current state is unknown.` });
  const id = crypto.randomUUID();
  closeToast(problemToastId(command));
  showToast({ id, type: "loading", text: `Sending ${command} ${formatTelemetry(value)}…` });
  const { success, problem } = outcomeToasts(command, value, await sendCommand(command, value));
  if (success) showToast({ ...success, id });
  else closeToast(id);
  if (problem) showToast(problem);
}
