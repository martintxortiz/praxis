import { telemetry } from "../../channels/telemetry.ts";
import { text } from "../model/fields.ts";
import { isStale, sourceFields, type Source } from "./source.ts";

/**
 * For widgets that send a command. If they show a state, it is what `channel` reports, never what was pressed or sent:
 * a command that was accepted says nothing about what the hardware did.
 */
export const commandFields = {
  /** The command that is sent. */
  command: text(),
  /** The channel measures what the command changes. */
  ...sourceFields,
};

export interface CommandRequest {
  readonly command: string;
  /** Null when it depends on the reported state, and that is unknown or stale. */
  readonly value: boolean | null;
}

/** The last state that was reported, also when it is stale. Undefined when there is none. Unknown is not the same as off. */
export function reportedState({ channel }: { readonly channel: string }): boolean | undefined {
  const value = channel ? telemetry.latest(channel) : undefined;
  return typeof value === "boolean" ? value : undefined;
}

/** Sends the opposite of what is reported. Never of a stale state, because the hardware may have changed since. */
export function toggleRequest(widget: Source & { readonly command: string }): CommandRequest {
  const state = reportedState(widget);
  return { command: widget.command, value: state === undefined || isStale(widget) ? null : !state };
}
