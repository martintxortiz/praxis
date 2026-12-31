import { ContextMenu } from "@kobalte/core/context-menu";
import type { JSX } from "@solidjs/web";
import { Show } from "solid-js";
import { cn } from "@/lib/cn";
import { Icon, type IconShape } from "./icon";
import { POPUP, POPUP_ICON, POPUP_ITEM } from "./styles";

const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/.test(navigator.userAgent);
export const isMac = () => IS_MAC;

export const formatShortcut = (keys: string) =>
  IS_MAC ? keys.replaceAll("Ctrl+Shift+", "⇧⌘").replaceAll("Ctrl+", "⌘").replaceAll("Shift+", "⇧").replaceAll("Alt+", "⌥") : keys;

export const MENU = cn(POPUP, "z-50 w-max");

const isInMenu = (element: Element | null) => Boolean(element?.closest("[role=menu]"));
let focusedBeforeMenu: Element | null = null;

export const focusedControl = () => (isInMenu(document.activeElement) ? focusedBeforeMenu : document.activeElement);

export const MenuPopup = (props: { class?: string; children: JSX.Element }) => (
  <ContextMenu.Portal>
    <ContextMenu.Content
      ref={() => {
        if (!isInMenu(document.activeElement)) focusedBeforeMenu = document.activeElement;
      }}
      onCloseAutoFocus={(e: Event) => {
        if (document.activeElement !== document.body && !isInMenu(document.activeElement)) e.preventDefault();
      }}
      class={cn(MENU, props.class)}
    >
      {props.children}
    </ContextMenu.Content>
  </ContextMenu.Portal>
);

export const MenuItem = (props: { icon: IconShape; label: string; shortcut?: string; disabled?: boolean; onSelect?: () => void }) => (
  <ContextMenu.Item disabled={props.disabled} onSelect={() => props.onSelect?.()} class={POPUP_ITEM}>
    <Icon icon={props.icon} class={POPUP_ICON} />
    <span class="whitespace-nowrap">{props.label}</span>
    <Show when={props.shortcut}>
      <kbd class="ml-auto shrink-0 pl-6 font-sans text-xs text-neutral-400 group-data-[highlighted]:text-neutral-300 group-data-[disabled]:group-data-[highlighted]:text-neutral-400">
        {props.shortcut}
      </kbd>
    </Show>
  </ContextMenu.Item>
);

export const MenuSeparator = () => <ContextMenu.Separator class="mx-1 my-1 h-px border-0 bg-line-strong" />;
