/** Class names shared by several controls, so they keep the same look. */

/** Outline of the control that has the keyboard focus. */
export const FOCUS_RING = "focus-visible:outline-1 focus-visible:outline-neutral-400";

export const FADE = "transition-opacity duration-100 data-[ending-style]:opacity-0 data-[starting-style]:opacity-0";

/** Menus and select lists. Their rows match the tree: 26px high, 16px icons, 8px gap. */
export const POPUP = "flex flex-col rounded-[2px] bg-surface-raised p-1 text-[13px] text-neutral-200 shadow-lg shadow-black/40 outline-none";
export const POPUP_ITEM =
  "group flex h-6.5 cursor-pointer select-none items-center gap-2 rounded-[2px] px-2 text-[13px] text-neutral-200 outline-none data-[highlighted]:bg-surface-raised-hover data-[highlighted]:text-neutral-100 data-[disabled]:cursor-default data-[disabled]:opacity-40 data-[disabled]:data-[highlighted]:bg-transparent data-[disabled]:data-[highlighted]:text-neutral-200";
export const POPUP_ICON =
  "shrink-0 text-neutral-400 group-data-[highlighted]:text-neutral-200 group-data-[disabled]:group-data-[highlighted]:text-neutral-400";

/** Background of inputs, in panels and in dialogs. */
export const PANEL_FIELD = "rounded-[2px] bg-surface-hover hover:bg-surface-active";
export const DIALOG_FIELD = "rounded-[2px] bg-field hover:bg-field-hover disabled:hover:bg-field data-[disabled]:hover:bg-field";

/** Text field. Add one of the backgrounds above, and a height. */
export const INPUT = `${FOCUS_RING} w-full min-w-0 px-2 text-[13px] text-neutral-100 placeholder:text-neutral-400 disabled:cursor-not-allowed disabled:opacity-60`;
/** Text field that shares its box with something else, such as a unit. The box shows the focus instead of the input. */
export const INPUT_BOX = "flex h-7 min-w-0 items-center has-[input:focus]:outline-1 has-[input:focus]:outline-neutral-400";
export const BARE_INPUT = "w-full min-w-0 bg-transparent text-[13px] text-neutral-100 outline-none placeholder:text-neutral-400";

export const BUTTON = `${FOCUS_RING} inline-flex h-7 shrink-0 cursor-pointer items-center justify-center rounded-[2px] bg-surface-raised px-3 text-[13px] whitespace-nowrap text-neutral-200 hover:bg-surface-raised-hover disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-surface-raised`;

export const SECTION_HEADER = "flex h-7 shrink-0 items-center px-2 text-xs leading-none text-neutral-400 uppercase";
