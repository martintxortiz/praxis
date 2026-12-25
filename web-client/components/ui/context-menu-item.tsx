"use client";

import { ContextMenu } from "@base-ui/react/context-menu";
import type { CarbonIconType } from "@carbon/icons-react";
import {
  POPUP_ICON_CLASS,
  POPUP_ITEM_CLASS,
  POPUP_SEPARATOR_CLASS,
  POPUP_SHORTCUT_CLASS,
} from "@/lib/ui";

export function isMacPlatform(): boolean {
  return typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/.test(navigator.userAgent);
}

export function ContextMenuItem({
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
    <ContextMenu.Item disabled={disabled} onClick={onClick} className={POPUP_ITEM_CLASS}>
      <Icon size={16} className={POPUP_ICON_CLASS} />
      <span className="whitespace-nowrap">{label}</span>
      {shortcut && <kbd className={POPUP_SHORTCUT_CLASS}>{shortcut}</kbd>}
    </ContextMenu.Item>
  );
}

export function ContextMenuSeparator() {
  return <ContextMenu.Separator className={POPUP_SEPARATOR_CLASS} />;
}
