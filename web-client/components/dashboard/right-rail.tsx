import {
  ContainerImage,
  Edit,
  OverflowMenuHorizontal,
} from "@carbon/icons-react";
import { IconButton } from "@/components/ui/icon-button";

export function RightRail() {
  return (
    <aside
      aria-label="Secondary rail"
      className="flex w-9 shrink-0 flex-col items-center justify-between border-l border-line py-1"
    >
      <div className="flex flex-col items-center gap-0.5">
        <IconButton icon={OverflowMenuHorizontal} label="More options" />
        <IconButton icon={Edit} label="Edit" />
      </div>

      <IconButton icon={ContainerImage} label="Events" />
    </aside>
  );
}
