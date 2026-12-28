"use client";

import { ContextMenu } from "@base-ui/react/context-menu";
import type { CarbonIconType } from "@carbon/icons-react";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/cn";
import { FADE, POPUP, POPUP_ICON, POPUP_ITEM } from "./styles";

/** The parts of a menu, inside Base UI's `ContextMenu.Root`, or `Menu.Root` for one that opens from a button. */

/** Only call this in the browser, such as in an open menu. */
export const isMac = () => /Mac|iPhone|iPad|iPod/.test(navigator.userAgent);

export function MenuPopup({
  className,
  children,
  ...position
}: { className?: string; children: ReactNode } & Pick<ComponentProps<typeof ContextMenu.Positioner>, "align" | "sideOffset" | "alignOffset">) {
  return (
    <ContextMenu.Portal>
      <ContextMenu.Positioner className="z-50 outline-none" {...position}>
        <ContextMenu.Popup className={cn(POPUP, FADE, "w-max", className)}>{children}</ContextMenu.Popup>
      </ContextMenu.Positioner>
    </ContextMenu.Portal>
  );
}

export function MenuItem({
  icon: Icon,
  label,
  shortcut,
  disabled,
  onClick,
}: {
  icon: CarbonIconType;
  label: string;
  shortcut?: string;
  disabled?: boolean;
  onClick?: () => void;
}) {
  return (
    <ContextMenu.Item disabled={disabled} onClick={onClick} className={POPUP_ITEM}>
      <Icon size={16} className={POPUP_ICON} />
      <span className="whitespace-nowrap">{label}</span>
      {shortcut && (
        <kbd className="ml-auto shrink-0 pl-6 font-sans text-xs text-neutral-400 group-data-[highlighted]:text-neutral-300 group-data-[disabled]:group-data-[highlighted]:text-neutral-400">
          {shortcut}
        </kbd>
      )}
    </ContextMenu.Item>
  );
}

export const MenuSeparator = () => <ContextMenu.Separator className="mx-1 my-1 h-px bg-white/10" />;
