import type { ToastOptions } from "@/components/ui/toast";
import { formatTelemetry } from "./telemetry.ts";

/** How a request ended. It says nothing about what the hardware did, which is only visible in telemetry. */
export interface CommandOutcome {
  /** "rejected" was never sent. "unknown" may or may not have been executed. */
  readonly outcome: "succeeded" | "failed" | "unknown" | "rejected";
  /** How many devices should have executed it, and how many of those confirmed that they did. Both 0 when that is not known. */
  readonly devices: number;
  readonly confirmed: number;
  /** What went wrong, with the name of each device. */
  readonly error: string;
}

const count = (devices: number) => `${devices} ${devices === 1 ? "device" : "devices"}`;

/** Identifies the toast about what went wrong with a command. Sending the command again closes it. */
export const problemToastId = (key: string) => `${key} problem`;

/** Tells the user how a request ended: one toast for the devices that confirmed, and one for the others. */
export function outcomeToasts(key: string, value: boolean, { outcome, devices, confirmed, error }: CommandOutcome) {
  const name = `${key} ${formatTelemetry(value)}`;
  const missing = devices - confirmed;
  const success: ToastOptions | null =
    confirmed > 0 ? { type: "success", text: `${name}: confirmed by ${missing > 0 ? `${confirmed} of ` : ""}${count(devices)}.` } : null;
  if (outcome === "succeeded") return { success, problem: null };

  const from = missing > 0 ? ` from ${count(missing)}` : "";
  const text = {
    failed: `failed on ${count(missing)}.`,
    unknown: `no answer${from}, it may or may not have been executed.`,
    rejected: "not sent.",
  }[outcome];
  const problem: ToastOptions = {
    id: problemToastId(key),
    type: outcome === "unknown" ? "warning" : "error",
    text: `${name}: ${text} ${error}`.trim(),
    stays: true,
  };
  return { success, problem };
}

/** Longer than the server waits for the API. */
const TIMEOUT_MS = 12_000;

/** Sends a value to every device that registered the command, and waits for their answers. Never tries again by itself. */
export async function sendCommand(key: string, value: boolean): Promise<CommandOutcome> {
  try {
    const response = await fetch(`/api/commands/${key}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ value }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.ok) return (await response.json()) as CommandOutcome;
  } catch {} // The same as an answer that cannot be used: it may have been sent.
  return { outcome: "unknown", devices: 0, confirmed: 0, error: "Couldn’t reach the server." };
}
