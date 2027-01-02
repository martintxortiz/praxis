import type { JSX } from "@solidjs/web";
import { createSignal, For } from "solid-js";
import { Icon, type IconShape } from "@/components/ui/icon";
import { BoxIcon, DataBaseIcon, PasswordIcon, UserIcon } from "@/components/ui/icons";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SearchHeader } from "@/components/ui/search-header";
import { TREE_ROW } from "@/components/ui/tree-row";
import { ArchivePage } from "@/features/nodes/archive-page";
import { DataPage } from "@/features/storage/data-page";
import { cn } from "@/lib/cn";
import { currentPath } from "@/lib/router";
import { itemPath } from "@/lib/routes";
import { ApiKeysPage, UsersPage } from "./settings-page";

interface SettingsEntry {
  readonly id: string;
  readonly label: string;
  readonly icon: IconShape;
  readonly words: string;
  readonly page: () => JSX.Element;
}

export const SETTINGS_PAGES: readonly SettingsEntry[] = [
  { id: "users", label: "Users", icon: UserIcon, words: "auth access account login password", page: () => <UsersPage /> },
  { id: "api-keys", label: "API keys", icon: PasswordIcon, words: "auth access devices secrets tokens", page: () => <ApiKeysPage /> },
  { id: "data", label: "Data", icon: DataBaseIcon, words: "storage size space samples devices delete", page: () => <DataPage /> },
  { id: "archive", label: "Archive", icon: BoxIcon, words: "workspaces channels devices restore delete remove", page: () => <ArchivePage /> },
];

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
            return (
              <a
                href={href}
                aria-current={isActive() ? "page" : undefined}
                class={cn(
                  TREE_ROW,
                  isActive() ? "bg-surface-active text-neutral-50 hover:bg-surface-hover" : "text-neutral-400 hover:bg-surface-hover hover:text-neutral-200",
                  "shrink-0 pl-1.5",
                )}
              >
                <Icon icon={icon} class={isActive() ? "text-neutral-50" : "text-neutral-400"} />
                {label}
              </a>
            );
          }}
        </For>
      </ScrollArea>
    </>
  );
}
