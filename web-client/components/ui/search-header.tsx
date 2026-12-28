import type { JSX } from "@solidjs/web";
import { cn } from "@/lib/cn";
import { Icon } from "./icon";
import { SearchIcon } from "./icons";
import { INPUT_BOX } from "./styles";

/** Search box at the top of a panel, with buttons that appear while the pointer is over the panel (`group/panel`). */
export const SearchHeader = (props: { label: string; query: string; onQueryChange: (query: string) => void; children?: JSX.Element }) => (
  <div class="flex shrink-0 items-center justify-between gap-0.5 px-1 pt-1 pb-px text-[13px] text-neutral-400">
    <label
      class={cn(
        INPUT_BOX,
        "flex-1 cursor-text gap-2 rounded-[2px] px-1.5 hover:bg-surface-hover hover:text-neutral-200 focus-within:bg-surface-hover focus-within:text-white",
      )}
    >
      <Icon icon={SearchIcon} />
      <input
        type="text"
        value={props.query}
        onInput={(e) => props.onQueryChange(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          props.onQueryChange("");
          e.currentTarget.blur();
        }}
        placeholder="Search"
        aria-label={props.label}
        class="w-full min-w-0 truncate bg-transparent text-[13px] text-current outline-none placeholder:text-current"
      />
    </label>
    <div class="flex shrink-0 items-center gap-0.5 opacity-0 focus-within:opacity-100 group-hover/panel:opacity-100 pointer-coarse:opacity-100">
      {props.children}
    </div>
  </div>
);
