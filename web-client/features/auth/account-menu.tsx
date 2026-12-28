import { DropdownMenu } from "@kobalte/core/dropdown-menu";
import { For } from "solid-js";
import { Icon } from "@/components/ui/icon";
import { IconButton } from "@/components/ui/icon-button";
import { CheckmarkIcon, LogoutIcon, UserIcon } from "@/components/ui/icons";
import { MENU, MenuItem, MenuSeparator } from "@/components/ui/menu";
import { POPUP_ICON, POPUP_ITEM } from "@/components/ui/styles";
import { showToast } from "@/components/ui/toast";
import { cn } from "@/lib/cn";
import { createStored } from "@/lib/follow";
import { CONNECTION_LOST } from "@/lib/result";
import { LOGIN } from "@/lib/routes";
import { THEME_KEY, THEME_LABELS, THEMES, parseTheme, setTheme } from "@/lib/theme";

async function logOut() {
  const response = await fetch("/api/v1/logout", { method: "POST" }).catch(() => null);
  // 401 means that the session has already ended.
  if (response?.ok || response?.status === 401) location.assign(LOGIN);
  else showToast({ type: "error", title: "Couldn’t log out", text: CONNECTION_LOST.error });
}

export function AccountMenu() {
  const theme = createStored(THEME_KEY, parseTheme);

  return (
    <DropdownMenu placement="bottom-end" gutter={4}>
      <DropdownMenu.Trigger
        as={IconButton}
        icon={UserIcon}
        label="Account"
        class="data-[expanded]:bg-surface-active data-[expanded]:text-neutral-100"
      />
      <DropdownMenu.Portal>
        <DropdownMenu.Content class={cn(MENU, "min-w-44")}>
          <DropdownMenu.Group>
            <DropdownMenu.GroupLabel class="px-2 py-1 text-[11px] font-medium tracking-wide text-neutral-400 uppercase select-none">
              Theme
            </DropdownMenu.GroupLabel>
            <DropdownMenu.RadioGroup value={theme()} onChange={(value) => setTheme(parseTheme(value))}>
              <For each={THEMES}>
                {(option) => (
                  <DropdownMenu.RadioItem value={option} class={POPUP_ITEM}>
                    <span class="flex size-4 shrink-0 items-center justify-center">
                      <DropdownMenu.ItemIndicator>
                        <Icon icon={CheckmarkIcon} class={POPUP_ICON} />
                      </DropdownMenu.ItemIndicator>
                    </span>
                    <span class="whitespace-nowrap">{THEME_LABELS[option]}</span>
                  </DropdownMenu.RadioItem>
                )}
              </For>
            </DropdownMenu.RadioGroup>
          </DropdownMenu.Group>
          <MenuSeparator />
          <MenuItem icon={LogoutIcon} label="Log out" onSelect={() => void logOut()} />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu>
  );
}
