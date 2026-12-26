import { randomId } from "@/lib/values";
import { closeToast, showToast } from "@/components/ui/toast";
import { formatCommandValue, outcomeToasts, problemToastId, sendCommand } from "@/features/channels/commands";
import type { CommandRequest } from "./widgets/command";

/** Sends what was pressed on a schematic. What the hardware did only shows in the state channel. The test page replaces `send`. */
export async function sendFromSchematic({ command, value }: CommandRequest, send = sendCommand) {
  if (!command) return showToast({ type: "info", text: "This control has no command yet. Choose one in edit mode." });
  if (value === null) return showToast({ type: "warning", title: command, text: "Not sent, because the current state is unknown or stale." });
  const id = randomId();
  closeToast(problemToastId(command));
  showToast({ id, type: "loading", text: `Sending ${command} ${formatCommandValue(value)}…` });
  const { success, problem } = outcomeToasts(command, value, await send(command, value));
  if (success) showToast({ ...success, id });
  else closeToast(id);
  if (problem) showToast(problem);
}
