import type { Metadata } from "next";
import { DynamicMarker } from "@/components/dashboard/dynamic-marker";
import { decodeRouteParam, findLeafNode } from "@/lib/nodes";
import { getNodes } from "@/lib/praxis-api";

export async function generateMetadata({
  params,
}: PageProps<"/dashboard/channel/[id]">): Promise<Metadata> {
  const { id } = await params;
  const item = findLeafNode(await getNodes("Channels"), decodeRouteParam(id));
  return item ? { title: item.name } : {};
}

export default function ChannelPage() {
  return <DynamicMarker />;
}
