export const FOCUS_RING = "focus-visible:outline-1 focus-visible:outline-accent-light";

export const POPUP = "flex flex-col rounded-[2px] bg-popup p-1 text-[13px] text-neutral-200 ring-1 ring-line-strong shadow-lg shadow-shade outline-none";
export const POPUP_ITEM =
  "group flex h-6.5 cursor-pointer select-none items-center gap-2 rounded-[2px] px-2 text-[13px] text-neutral-200 outline-none data-[highlighted]:bg-popup-hover data-[highlighted]:text-neutral-100 data-[disabled]:cursor-default data-[disabled]:opacity-65 data-[disabled]:data-[highlighted]:bg-transparent data-[disabled]:data-[highlighted]:text-neutral-200";
export const POPUP_ICON =
  "shrink-0 text-neutral-400 group-data-[highlighted]:text-neutral-200 group-data-[disabled]:group-data-[highlighted]:text-neutral-400";

export const PANEL_FIELD = "rounded-[2px] bg-surface-hover hover:bg-surface-active";
export const DIALOG_FIELD = "rounded-[2px] bg-field hover:bg-field-hover disabled:hover:bg-field data-[disabled]:hover:bg-field";

export const INPUT = `${FOCUS_RING} w-full min-w-0 px-2 text-[13px] text-neutral-100 placeholder:text-neutral-400 disabled:cursor-not-allowed disabled:opacity-65`;
export const DIALOG_INPUT = `${DIALOG_FIELD} ${INPUT} h-7`;
export const INPUT_BOX = "flex h-7 min-w-0 items-center has-[input:focus]:outline-1 has-[input:focus]:outline-accent-light";
export const BARE_INPUT = "w-full min-w-0 bg-transparent text-[13px] text-neutral-100 outline-none placeholder:text-neutral-400";
export const CLEAR_BUTTON = `${FOCUS_RING} flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[2px] text-neutral-400 hover:text-neutral-100`;

export const BUTTON = `${FOCUS_RING} inline-flex h-7 shrink-0 cursor-pointer items-center justify-center rounded-[2px] bg-surface-raised px-3 text-[13px] whitespace-nowrap text-neutral-200 hover:bg-surface-raised-hover disabled:cursor-not-allowed disabled:opacity-65 disabled:hover:bg-surface-raised`;
export const PRIMARY_BUTTON = `${FOCUS_RING} inline-flex h-7 shrink-0 cursor-pointer items-center justify-center rounded-[2px] bg-accent px-3 text-[13px] font-medium whitespace-nowrap text-white enabled:hover:brightness-110 disabled:cursor-not-allowed`;

export const LIST_ROW = "flex h-7 items-center gap-2 rounded-[2px] pl-2 text-[13px] text-neutral-200 hover:bg-surface-hover";

export const SECTION_HEADER = "flex h-7 shrink-0 items-center px-2 text-xs leading-none text-neutral-400 uppercase";
