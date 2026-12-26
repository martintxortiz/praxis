import { ContainerImage, OverflowMenuHorizontal } from "@carbon/icons-react";
import type { ReactNode } from "react";
import { IconButton } from "@/components/ui/icon-button";

/** Everything to the right of the sidebar. Each page fills in its own content, side panel and rail buttons. */
export function PageFrame({ children, sidePanel, railButtons }: { children?: ReactNode; sidePanel?: ReactNode; railButtons?: ReactNode }) {
  return (
    <>
      <div className="relative flex min-h-0 min-w-0 flex-1">
        <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-auto">{children}</main>
        {sidePanel}
      </div>
      <aside aria-label="Secondary rail" className="flex w-9 shrink-0 flex-col items-center justify-between border-l border-line py-1">
        <div className="flex flex-col items-center gap-0.5">
          {/* TODO: these two buttons do nothing yet. */}
          <IconButton icon={OverflowMenuHorizontal} label="More options" disabled />
          {railButtons}
        </div>
        <IconButton icon={ContainerImage} label="Events" disabled />
      </aside>
    </>
  );
}
