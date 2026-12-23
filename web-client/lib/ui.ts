/** Shared keyboard focus ring across buttons, tree rows, and form controls. */
export const FOCUS_RING =
  "focus-visible:outline-1 focus-visible:outline-neutral-400";

/** Shared fade transition for Base UI popups and dialogs. */
export const POPUP_MOTION =
  "transition-opacity duration-100 data-[ending-style]:opacity-0 data-[starting-style]:opacity-0";

/** Shared popup surface for context menus and selects. */
export const POPUP_CLASS =
  "flex flex-col rounded-[2px] bg-surface-raised p-1 text-[13px] text-neutral-200 shadow-lg shadow-black/40 outline-none";

/** Popup rows share the tree's 26px row height, 16px icons, and 8px gap. */
export const POPUP_ITEM_CLASS =
  "group flex h-6.5 cursor-pointer select-none items-center gap-2 rounded-[2px] px-2 text-[13px] text-neutral-200 outline-none data-[highlighted]:bg-surface-raised-hover data-[highlighted]:text-neutral-100";

export const POPUP_ICON_CLASS =
  "shrink-0 text-neutral-400 group-data-[highlighted]:text-neutral-200";
