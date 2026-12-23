"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { cn } from "@/lib/cn";
import { resolveRouteItem, type WorkspaceNode } from "@/lib/dashboard-data";

const DEFAULT_TITLE = "Praxis";

export function ActiveItemTitle({
  workspaces,
}: {
  workspaces: readonly WorkspaceNode[] | null;
}) {
  const item = resolveRouteItem(usePathname(), workspaces);
  const title = item?.name ?? DEFAULT_TITLE;

  useEffect(() => {
    document.title = title;
  }, [title]);

  if (!item) return null;

  const Icon = item.icon;
  return (
    <div className="flex min-w-0 items-center gap-2 pl-[9px]">
      {Icon && (
        <Icon
          size={16}
          aria-hidden="true"
          className="shrink-0 text-neutral-400"
        />
      )}
      <h1
        className={cn(
          "truncate text-[13px] text-neutral-200",
          item.mono && "font-mono",
        )}
      >
        {item.name}
      </h1>
    </div>
  );
}
