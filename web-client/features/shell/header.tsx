import { Logo } from "@/components/ui/logo";
import { FOCUS_RING } from "@/components/ui/styles";
import { AccountMenu } from "@/features/auth/account-menu";
import { cn } from "@/lib/cn";
import { HOME } from "@/lib/routes";
import { Clock } from "./clock";
import { ConnectionStatus } from "./connection-status";
import { PageTitle } from "./page-title";

export function Header() {
  return (
    <header class="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-line pr-1">
      <div class="flex min-w-0 items-center">
        <div class="flex w-9 shrink-0 items-center justify-center">
          <a href={HOME} aria-label="Praxis home" class={cn("flex size-7 shrink-0 items-center justify-center rounded-[2px]", FOCUS_RING)}>
            <Logo />
          </a>
        </div>

        <PageTitle />
      </div>

      <div class="flex shrink-0 items-center gap-0.5">
        <div class="flex h-7 items-center gap-1 px-2 font-mono text-[13px] text-neutral-300">
          <Clock />
          <span class="text-neutral-400">UTC</span>
        </div>
        <ConnectionStatus />
        <AccountMenu />
      </div>
    </header>
  );
}
