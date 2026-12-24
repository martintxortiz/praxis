import type { Metadata } from "next";
import { DynamicMarker } from "@/components/dashboard/dynamic-marker";
import { decodeRouteParam, findDeviceSpec } from "@/lib/nodes";

export async function generateMetadata({
  params,
}: PageProps<"/dashboard/device/[id]">): Promise<Metadata> {
  const { id } = await params;
  const item = findDeviceSpec(decodeRouteParam(id));
  return item ? { title: item.name } : {};
}

export default function DevicePage() {
  return <DynamicMarker />;
}
