import { telemetry } from "../../channels/telemetry.ts";
import { text } from "../model/fields.ts";

/**
 * For widgets that send a command. If they show a state, it is what `channel` reports, never what was pressed or sent:
 * a command that was accepted says nothing about what the hardware did.
 */
export const commandFields = {
  /** The command that is sent. */
  command: text(),
  /** The channel that measures what the command changes. */
  channel: text(),
};

export interface CommandRequest {
  readonly command: string;
  /** Null when it depends on the reported state, and that is not known. */
  readonly value: boolean | null;
}

/** Undefined while nothing is reported, such as without a connection. Unknown is not the same as off. */
export function reportedState({ channel }: { readonly channel: string }): boolean | undefined {
  const value = channel ? telemetry.latest(channel) : undefined;
  return typeof value === "boolean" ? value : undefined;
}

/** Sends the opposite of what is reported. */
export function toggleRequest(widget: { readonly command: string; readonly channel: string }): CommandRequest {
  const state = reportedState(widget);
  return { command: widget.command, value: state === undefined ? null : !state };
}
