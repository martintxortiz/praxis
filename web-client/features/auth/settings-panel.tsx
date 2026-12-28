import type { JSX } from "@solidjs/web";
import { createSignal, For } from "solid-js";
import { rowClass } from "@/components/tree/row";
import { Icon, type IconShape } from "@/components/ui/icon";
import { BoxIcon, DataBaseIcon, PasswordIcon, UserIcon } from "@/components/ui/icons";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SearchHeader } from "@/components/ui/search-header";
import { ArchivePage } from "@/features/nodes/archive-page";
import { DataPage } from "@/features/storage/data-page";
import { cn } from "@/lib/cn";
import { currentPath } from "@/lib/router";
import { itemPath } from "@/lib/routes";
import { ApiKeysPage, UsersPage } from "./settings-page";

interface SettingsEntry {
  /** The end of its address. */
  readonly id: string;
  readonly label: string;
  readonly icon: IconShape;
  /** What else the search finds it by. */
  readonly words: string;
  readonly page: () => JSX.Element;
}

/** Every page of the settings. A new one only needs an entry here. */
export const SETTINGS_PAGES: readonly SettingsEntry[] = [
  { id: "users", label: "Users", icon: UserIcon, words: "auth access account login password", page: () => <UsersPage /> },
  { id: "api-keys", label: "API keys", icon: PasswordIcon, words: "auth access devices secrets tokens", page: () => <ApiKeysPage /> },
  { id: "data", label: "Data", icon: DataBaseIcon, words: "storage size space samples devices delete", page: () => <DataPage /> },
  { id: "archive", label: "Archive", icon: BoxIcon, words: "workspaces channels devices restore delete remove", page: () => <ArchivePage /> },
];

/** Takes the place of the trees while the settings are open: a search, and the pages it finds. */
export function SettingsPanel() {
  const [query, setQuery] = createSignal("");
  const found = () => SETTINGS_PAGES.filter(({ label, words }) => `${label} ${words}`.toLowerCase().includes(query().trim().toLowerCase()));

  return (
    <>
      <SearchHeader label="Search settings" query={query()} onQueryChange={setQuery} />
      <ScrollArea class="flex flex-col gap-px px-1 pt-px pb-1">
        <For
          each={found()}
          fallback={
            <div role="status" class="px-1.5 py-2 text-[13px] text-neutral-400">
              No matches
            </div>
          }
        >
          {({ id, label, icon }) => {
            const href = itemPath("settings", id);
            const isActive = () => currentPath() === href;
            const look = () => ({ isSelected: false, isActive: isActive(), isMenuOpen: false, leadsToActive: false, dropAt: null });
            return (
              <a href={href} aria-current={isActive() ? "page" : undefined} class={cn(rowClass(look()), "shrink-0 pl-1.5")}>
                <Icon icon={icon} class={isActive() ? "text-white" : "text-neutral-400"} />
                {label}
              </a>
            );
          }}
        </For>
      </ScrollArea>
    </>
  );
}
