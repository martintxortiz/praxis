import { cookies } from "next/headers";
import { Suspense } from "react";
import { readTreePrefs, treeCookie } from "@/components/tree/tree-prefs";
import { DeviceTree } from "./device-tree";

/** Sidebar panel with the devices. */
export const DeviceTreePanel = () => (
  <Suspense fallback={null}>
    <LoadedPanel />
  </Suspense>
);

async function LoadedPanel() {
  const cookieStore = await cookies();
  return <DeviceTree initialPrefs={readTreePrefs(cookieStore.get(treeCookie("devices"))?.value)} />;
}
