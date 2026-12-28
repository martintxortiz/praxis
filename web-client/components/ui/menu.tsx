import { ContextMenu } from "@kobalte/core/context-menu";
import type { JSX } from "@solidjs/web";
import { Show } from "solid-js";
import { cn } from "@/lib/cn";
import { Icon, type IconShape } from "./icon";
import { FADE, POPUP, POPUP_ICON, POPUP_ITEM } from "./styles";

/** The parts of a menu, inside Kobalte's `ContextMenu`, or `DropdownMenu` for one that opens from a button. */

export const isMac = () => /Mac|iPhone|iPad|iPod/.test(navigator.userAgent);

export const MENU = cn(POPUP, FADE, "z-50 w-max");

const isInMenu = (element: Element | null) => Boolean(element?.closest("[role=menu]"));
let focusedBeforeMenu: Element | null = null;

/** What should get the focus back after a dialog that opens now. A menu is gone by then, so its own items do not count. */
export const focusedControl = () => (isInMenu(document.activeElement) ? focusedBeforeMenu : document.activeElement);

/** What is in a context menu. It is created again every time the menu opens. */
export const MenuPopup = (props: { class?: string; children: JSX.Element }) => (
  <ContextMenu.Portal>
    <ContextMenu.Content
      ref={() => {
        if (!isInMenu(document.activeElement)) focusedBeforeMenu = document.activeElement;
      }}
      // The menu gives back the focus after it has faded out. By then it may be in a dialog that an item opened.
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

export const MenuSeparator = () => <ContextMenu.Separator class="mx-1 my-1 h-px border-0 bg-white/10" />;
