import { request } from "@/features/nodes/api";
import { isChannelKey } from "@/features/nodes/node";

/** Passes the recorded samples of a channel on to the browser, which cannot reach the API itself. The API checks the parameters. */
export async function GET({ url }: Request, { params }: RouteContext<"/api/channels/[key]/history">) {
  const { key } = await params;
  if (!isChannelKey(key)) return new Response(null, { status: 404 });
  const result = await request(`/channels/${key}/history${new URL(url).search}`);
  return result.ok ? Response.json(result.value) : Response.json({ error: result.error }, { status: 502 });
}
