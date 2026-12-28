import type { JSX } from "@solidjs/web";
import { IconButton } from "@/components/ui/icon-button";
import { OverflowMenuHorizontalIcon } from "@/components/ui/icons";

/** Everything to the right of the sidebar. Each page fills in its own content, side panel and rail buttons. */
export const PageFrame = (props: { children?: JSX.Element; sidePanel?: JSX.Element; railButtons?: JSX.Element }) => (
  <>
    <div class="relative flex min-h-0 min-w-0 flex-1">
      <main class="flex min-h-0 min-w-0 flex-1 flex-col overflow-auto">{props.children}</main>
      {props.sidePanel}
    </div>
    <aside aria-label="Secondary rail" class="flex w-9 shrink-0 flex-col items-center gap-0.5 border-l border-line py-1">
      <IconButton icon={OverflowMenuHorizontalIcon} label="More options" disabled />
      {props.railButtons}
    </aside>
  </>
);
