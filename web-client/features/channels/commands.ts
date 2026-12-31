import type { Message } from "@/components/ui/message";
import type { ToastOptions } from "@/components/ui/toast";
import { CONNECTION_LOST, errorMessage } from "../../lib/result.ts";
import { isFiniteNumber, isRecord, isText } from "../../lib/values.ts";
import type { DataType } from "../nodes/node.ts";
import { timeline } from "../timeline/timeline.ts";
import { formatTelemetry } from "./telemetry.ts";

type CommandValue = boolean | number | string;

const NUMBERS = { int: /^[+-]?\d+$/, float: /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i };

export function parseCommandValue(type: DataType, text: string): CommandValue | undefined {
  if (type === "bool") return text === "true" ? true : text === "false" ? false : undefined;
  if (type === "str") return text || undefined;
  const value = Number(text);
  if (!NUMBERS[type].test(text.trim()) || !Number.isFinite(value)) return undefined;
  return type === "float" || Number.isSafeInteger(value) ? value : undefined;
}

export const formatCommandValue = (value: CommandValue) => (typeof value === "number" ? String(value) : formatTelemetry(value));

export interface CommandOutcome {
  readonly outcome: "succeeded" | "failed" | "unknown" | "rejected";
  readonly devices: number;
  readonly confirmed: number;
  readonly problems: readonly DeviceProblem[];
  readonly error: string;
}

interface DeviceProblem {
  readonly device: string;
  readonly text: string;
}

const asSentence = (text: string) => `${text.replace(/^[a-z]+(?=[ ,.])/, (word) => word[0].toUpperCase() + word.slice(1))}.`;

const countDevices = (count: number, all: number) => `${count < all ? `${count} of ` : ""}${all} ${all === 1 ? "device" : "devices"}`;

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
    details:
      problems.length > 1
        ? [...Map.groupBy(problems, ({ text }) => text)].map(([text, same]) => ({ names: same.map(({ device }) => device), text: asSentence(text) }))
        : undefined,
  };
}

const titleOf = (key: string, value: CommandValue) => `${key} ${formatCommandValue(value)}`;

export const problemToastId = (key: string) => `${key} problem`;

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

const isProblem = (value: unknown): value is DeviceProblem => isRecord(value) && isText(value.device) && isText(value.text);

const TIMEOUT_MS = 12_000;

export const REPLAY_WARNING = "Go live to send commands.";

interface Destination {
  readonly devices: readonly string[];
  readonly workspaceId?: string;
}

export async function sendCommand(key: string, value: CommandValue, destination?: Destination): Promise<CommandOutcome> {
  const unknown: CommandOutcome = { outcome: "unknown", devices: 0, confirmed: 0, problems: [], error: CONNECTION_LOST.error };
  if (destination?.workspaceId !== undefined && !timeline.isLive) return { ...unknown, outcome: "rejected", error: REPLAY_WARNING };
  let response: Response;
  let data: unknown;
  try {
    response = await fetch(`/api/v1/commands/${encodeURIComponent(key)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ value, devices: destination?.devices, workspace_id: destination?.workspaceId }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    data = await response.json();
  } catch {
    return unknown;
  }
  if (response.status === 401) {
    if (typeof location !== "undefined" && location.pathname !== "/login") location.replace("/login");
    return { ...unknown, outcome: "rejected", error: "Log in first." };
  }
  if (!response.ok) {
    const error = errorMessage(data);
    const isRejected = error !== null && response.status >= 400 && response.status < 500;
    return isRejected
      ? { ...unknown, outcome: "rejected", error: error.replace(/ ?Nothing was sent\.$/, "") }
      : { ...unknown, error: error ?? unknown.error };
  }
  const { outcome, devices, confirmed, problems } = isRecord(data) ? data : {};
  return {
    outcome: outcome === "succeeded" || outcome === "failed" ? outcome : "unknown",
    devices: isFiniteNumber(devices) ? devices : 0,
    confirmed: isFiniteNumber(confirmed) ? confirmed : 0,
    problems: Array.isArray(problems) ? problems.filter(isProblem) : [],
    error: "",
  };
}
