import type { CommandOutcome, DeviceProblem } from "@/features/channels/commands";
import { request } from "@/features/nodes/api";
import { isChannelKey } from "@/features/nodes/node";
import { isFiniteNumber, isRecord, isText } from "@/lib/values";

const isProblem = (value: unknown): value is DeviceProblem => isRecord(value) && isText(value.device) && isText(value.text);

/**
 * Passes a command on to the API. Not a Server Action, because the browser sends those one at a time:
 * an urgent command would wait for whatever is still being answered or saved.
 */
export async function POST(incoming: Request, { params }: RouteContext<"/api/commands/[key]">) {
  // Browsers only let other sites send JSON after asking for permission, which this route never gives.
  if (incoming.headers.get("content-type") !== "application/json") return new Response(null, { status: 415 });
  const { key } = await params;
  const body: unknown = await incoming.json().catch(() => null);
  const answer = (outcome: Partial<CommandOutcome>) => Response.json({ devices: 0, confirmed: 0, problems: [], error: "", ...outcome });
  if (!isChannelKey(key) || !isRecord(body) || !(typeof body.value === "boolean" || isFiniteNumber(body.value) || isText(body.value)))
    return answer({ outcome: "rejected", error: "Invalid request." });

  const result = await request(`/commands/${key}`, "POST", { value: body.value });
  if (!result.ok) {
    // Only a 4xx promises that nothing was sent. After any other problem the device may have received it.
    const isRejected = result.status !== undefined && result.status >= 400 && result.status < 500;
    // "rejected" already says that nothing was sent.
    return answer(
      isRejected ? { outcome: "rejected", error: result.error.replace(/ ?Nothing was sent\.$/, "") } : { outcome: "unknown", error: result.error },
    );
  }
  const { outcome, devices, confirmed, problems } = isRecord(result.value) ? result.value : {};
  return answer({
    outcome: outcome === "succeeded" || outcome === "failed" ? outcome : "unknown",
    devices: isFiniteNumber(devices) ? devices : 0,
    confirmed: isFiniteNumber(confirmed) ? confirmed : 0,
    problems: Array.isArray(problems) ? problems.filter(isProblem) : [],
  });
}
