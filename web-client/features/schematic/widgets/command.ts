import { telemetry } from "../../channels/telemetry.ts";
import { text } from "../model/fields.ts";
import { isStale, sourceFields, type Source } from "./source.ts";

export const commandFields = {
  command: text(),
  ...sourceFields,
};

export interface CommandRequest {
  readonly command: string;
  readonly value: boolean | null;
}

export function reportedState({ channel }: { readonly channel: string }): boolean | undefined {
  const value = channel ? telemetry.latest(channel) : undefined;
  return typeof value === "boolean" ? value : undefined;
}

export function toggleRequest(widget: Source & { readonly command: string }): CommandRequest {
  const state = reportedState(widget);
  return { command: widget.command, value: state === undefined || isStale(widget) ? null : !state };
}
