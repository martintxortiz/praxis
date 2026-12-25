"use client";

import { usePathname } from "next/navigation";
import { useMemo } from "react";
import { buildTree } from "@/components/tree/tree";
import type { TreePrefs } from "@/components/tree/tree-prefs";
import { TreeView } from "@/components/tree/tree-view";
import { useTreePrefs } from "@/components/tree/use-tree-prefs";
import { itemPath, parseItemPath } from "@/lib/routes";
import { DEVICE_ITEMS } from "./devices";

/** The user can rearrange the devices, but only for this browser. */
export function DeviceTree({ initialPrefs }: { initialPrefs: TreePrefs }) {
  const [prefs, setPrefs] = useTreePrefs("devices", initialPrefs);
  const activePath = parseItemPath(usePathname());
  const tree = useMemo(() => {
    const moved = buildTree(
      DEVICE_ITEMS.map((item) => ({ ...item, parentId: prefs.parents[item.id] ?? item.parentId })),
      prefs.order,
    );
    // Items whose saved folder no longer exists would be missing.
    return moved.byId.size === DEVICE_ITEMS.length ? moved : buildTree(DEVICE_ITEMS, prefs.order);
  }, [prefs]);

  return (
    <TreeView
      label="Devices"
      tree={tree}
      prefs={prefs}
      setPrefs={setPrefs}
      hrefOf={(id) => itemPath("devices", id)}
      activeId={activePath?.tab === "devices" ? activePath.id : undefined}
      onMove={({ movedIds, parentId }) =>
        setPrefs((current) => ({ ...current, parents: { ...current.parents, ...Object.fromEntries(movedIds.map((id) => [id, parentId])) } }))
      }
    />
  );
}
