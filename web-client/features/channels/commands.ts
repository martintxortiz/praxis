import type { Message } from "@/components/ui/message";
import type { ToastOptions } from "@/components/ui/toast";
import { CONNECTION_LOST } from "../../lib/result.ts";
import type { DataType } from "../nodes/node.ts";
import { formatTelemetry } from "./telemetry.ts";

type CommandValue = boolean | number | string;

const NUMBERS = { int: /^[+-]?\d+$/, float: /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i };

/** What the user chose or typed, as a value of the type that the command takes. Undefined when it is not one, so that it is never sent. */
export function parseCommandValue(type: DataType, text: string): CommandValue | undefined {
  if (type === "bool") return text === "true" ? true : text === "false" ? false : undefined;
  if (type === "str") return text || undefined;
  const value = Number(text);
  if (!NUMBERS[type].test(text.trim()) || !Number.isFinite(value)) return undefined;
  return type === "float" || Number.isSafeInteger(value) ? value : undefined; // Larger ones would be sent as another number.
}

/** Shows all decimals, unlike telemetry: this is exactly what was sent. */
export const formatCommandValue = (value: CommandValue) => (typeof value === "number" ? String(value) : formatTelemetry(value));

/** How a request ended. It says nothing about what the hardware did, which is only visible in telemetry. */
export interface CommandOutcome {
  /** "rejected" was never sent. "unknown" may or may not have been executed. */
  readonly outcome: "succeeded" | "failed" | "unknown" | "rejected";
  /** How many devices should have executed it, and how many of those confirmed that they did. Both 0 when that is not known. */
  readonly devices: number;
  readonly confirmed: number;
  /** What went wrong, for each device that did not confirm. */
  readonly problems: readonly DeviceProblem[];
  /** What went wrong before any device was asked, or an empty text. */
  readonly error: string;
}

export interface DeviceProblem {
  /** The name of the device. */
  readonly device: string;
  readonly text: string;
}

/** Leaves a first word such as `p_lox` as it is. */
const asSentence = (text: string) => `${text.replace(/^[a-z]+(?=[ ,.])/, (word) => word[0].toUpperCase() + word.slice(1))}.`;

const countDevices = (count: number, all: number) => `${count < all ? `${count} of ` : ""}${all} ${all === 1 ? "device" : "devices"}`;

/** Says how a request ended, together with what was sent. */
export function describeOutcome(key: string, value: CommandValue, { outcome, devices, confirmed, problems, error }: CommandOutcome): Message {
  const missing = devices - confirmed;
  const from = missing > 0 ? ` from ${countDevices(missing, devices)}` : "";
  const summary = {
    succeeded: `Confirmed by ${countDevices(confirmed, devices)}.`,
    failed: `Failed on ${countDevices(missing, devices)}.`,
    unknown: `No answer${from}. It may have been executed.`,
    rejected: "Not sent.",
  }[outcome];
  const reason = problems.length === 1 ? `${problems[0].device}: ${problems[0].text}.` : error;
  return {
    type: ({ succeeded: "success", failed: "error", unknown: "warning", rejected: "error" } as const)[outcome],
    title: titleOf(key, value),
    text: `${summary} ${reason}`.trim(),
    // Devices with the same problem are listed together.
    details:
      problems.length > 1
        ? [...Map.groupBy(problems, ({ text }) => text)].map(([text, same]) => ({ names: same.map(({ device }) => device), text: asSentence(text) }))
        : undefined,
  };
}

const titleOf = (key: string, value: CommandValue) => `${key} ${formatCommandValue(value)}`;

/** Identifies the toast about what went wrong with a command. Sending the command again closes it. */
export const problemToastId = (key: string) => `${key} problem`;

/** Tells the user how a request ended: one toast for the devices that confirmed, and one for the others. */
export function outcomeToasts(
  key: string,
  value: CommandValue,
  result: CommandOutcome,
): { success: ToastOptions | null; problem: ToastOptions | null } {
  const { outcome, devices, confirmed } = result;
  return {
    success: confirmed > 0 ? { type: "success", title: titleOf(key, value), text: `Confirmed by ${countDevices(confirmed, devices)}.` } : null,
    problem: outcome === "succeeded" ? null : { ...describeOutcome(key, value, result), id: problemToastId(key), stays: true },
  };
}

/** Longer than the server waits for the API. */
const TIMEOUT_MS = 12_000;

/** Sends a value to every device that registered the command, and waits for their answers. Never tries again by itself. */
export async function sendCommand(key: string, value: CommandValue): Promise<CommandOutcome> {
  try {
    const response = await fetch(`/api/commands/${key}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ value }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.ok) return (await response.json()) as CommandOutcome;
  } catch {} // The same as an answer that cannot be used: it may have been sent.
  return { outcome: "unknown", devices: 0, confirmed: 0, problems: [], error: CONNECTION_LOST.error };
}
