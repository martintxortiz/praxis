import { Search } from "@carbon/icons-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { INPUT_BOX } from "./styles";

/** Search box at the top of a panel, with buttons that appear while the pointer is over the panel (`group/panel`). */
export function SearchHeader({
  label,
  query,
  onQueryChange,
  children,
}: {
  label: string;
  query: string;
  onQueryChange: (query: string) => void;
  children: ReactNode;
}) {
  return (
    <div className="flex shrink-0 items-center justify-between gap-0.5 px-1 pt-1 pb-px text-[13px] text-neutral-400">
      <label
        className={cn(
          INPUT_BOX,
          "flex-1 cursor-text gap-2 rounded-[2px] px-1.5 hover:bg-surface-hover hover:text-neutral-200 focus-within:bg-surface-hover focus-within:text-white",
        )}
      >
        <Search size={16} aria-hidden="true" className="shrink-0" />
        <input
          type="text"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            onQueryChange("");
            e.currentTarget.blur();
          }}
          placeholder="Search"
          aria-label={label}
          className="w-full min-w-0 truncate bg-transparent text-[13px] text-current outline-none placeholder:text-current"
        />
      </label>
      <div className="flex shrink-0 items-center gap-0.5 opacity-0 focus-within:opacity-100 group-hover/panel:opacity-100 pointer-coarse:opacity-100">
        {children}
      </div>
    </div>
  );
}
