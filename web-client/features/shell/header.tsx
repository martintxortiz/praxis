import { Logo } from "@/components/ui/logo";
import { FOCUS_RING } from "@/components/ui/styles";
import { AccountMenu } from "@/features/auth/account-menu";
import { cn } from "@/lib/cn";
import { HOME } from "@/lib/routes";
import { Clock } from "./clock";
import { ConnectionStatus } from "./connection-status";
import { PageTitle } from "./page-title";

/** The top bar: logo, name of the open item, UTC clock and connection status. */
export function Header() {
  return (
    <header class="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-line pr-1">
      <div class="flex min-w-0 items-center">
        <div class="flex w-9 shrink-0 items-center justify-center">
          <a href={HOME} aria-label="Praxis home" class={cn("flex size-7 shrink-0 items-center justify-center rounded-[2px]", FOCUS_RING)}>
            <Logo />
          </a>
        </div>

        {/* <button type="button" class={cn("flex h-7 cursor-pointer items-center justify-center gap-1.5 rounded-[2px] px-2 hover:bg-surface-hover", FOCUS_RING)}> */}
        {/* PROJECTS PART DO NOT DELETE */}
        {/* <span class="text-sm text-neutral-500">NOUS</span> */}
        {/* <span class="text-xs text-neutral-600">/</span> */}
        {/* </button> */}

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
