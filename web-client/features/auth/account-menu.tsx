"use client";

import { Menu } from "@base-ui/react/menu";
import { Checkmark, Logout, User } from "@carbon/icons-react";
import { useEffect } from "react";
import { IconButton } from "@/components/ui/icon-button";
import { MenuItem, MenuPopup, MenuSeparator } from "@/components/ui/menu";
import { POPUP_ICON, POPUP_ITEM } from "@/components/ui/styles";
import { showToast } from "@/components/ui/toast";
import { CONNECTION_LOST } from "@/lib/result";
import { THEME_KEY, THEME_LABELS, THEMES, applyTheme, parseTheme, setTheme } from "@/lib/theme";
import { useStored } from "@/lib/use-stored";
import { LOGIN } from "./session";

async function logOut() {
  const response = await fetch("/api/v1/logout", { method: "POST" }).catch(() => null);
  // 401 means that the session has already ended.
  if (response?.ok || response?.status === 401) location.assign(LOGIN);
  else showToast({ type: "error", title: "Couldn’t log out", text: CONNECTION_LOST.error });
}

export function AccountMenu() {
  const stored = useStored(THEME_KEY, parseTheme);
  const theme = stored ?? "default";

  // Keeps the root attribute synchronized with storage after hydration.
  useEffect(() => {
    if (stored !== null) applyTheme(stored);
  }, [stored]);

  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        render={<IconButton icon={User} label="Account" className="data-[popup-open]:bg-surface-active data-[popup-open]:text-neutral-100" />}
      />
      <MenuPopup align="end" sideOffset={4} className="min-w-44">
        <Menu.Group>
          <Menu.GroupLabel className="px-2 py-1 text-[11px] font-medium tracking-wide text-neutral-400 uppercase select-none">Theme</Menu.GroupLabel>
          <Menu.RadioGroup value={theme} onValueChange={(value) => setTheme(parseTheme(value))}>
            {THEMES.map((option) => (
              <Menu.RadioItem key={option} value={option} closeOnClick={false} className={POPUP_ITEM}>
                <span className="flex size-4 shrink-0 items-center justify-center">
                  <Menu.RadioItemIndicator>
                    <Checkmark size={16} className={POPUP_ICON} />
                  </Menu.RadioItemIndicator>
                </span>
                <span className="whitespace-nowrap">{THEME_LABELS[option]}</span>
              </Menu.RadioItem>
            ))}
          </Menu.RadioGroup>
        </Menu.Group>
        <MenuSeparator />
        <MenuItem icon={Logout} label="Log out" onClick={logOut} />
      </MenuPopup>
    </Menu.Root>
  );
}
