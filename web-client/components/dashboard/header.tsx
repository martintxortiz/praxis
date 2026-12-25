import { Notification, User, Wikis } from "@carbon/icons-react";
import Link from "next/link";
import { Suspense } from "react";
import { IconButton } from "@/components/ui/icon-button";
import { cn } from "@/lib/cn";
import { DASHBOARD_HOME } from "@/lib/nodes";
import { FOCUS_RING } from "@/lib/ui";
import { ActiveItemTitle } from "./header-title";

function BrandMark({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 100 100"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M29.72 1.08L67.88 39.24L59.28 47.84L21.12 9.68A3.7 3.7 0 0 1 21.12 4.45L24.49 1.08A3.7 3.7 0 0 1 29.72 1.08Z" />
      <path d="M80.8 52.16L98.92 70.28A3.7 3.7 0 0 1 98.92 75.51L95.55 78.88A3.7 3.7 0 0 1 90.32 78.88L72.2 60.76Z" />
      <path d="M98.92 29.72L60.76 67.88L52.16 59.28L90.32 21.12A3.7 3.7 0 0 1 95.55 21.12L98.92 24.49A3.7 3.7 0 0 1 98.92 29.72Z" />
      <path d="M47.84 80.8L29.72 98.92A3.7 3.7 0 0 1 24.49 98.92L21.12 95.55A3.7 3.7 0 0 1 21.12 90.32L39.24 72.2Z" />
      <path d="M70.28 98.92L32.12 60.76L40.72 52.16L78.88 90.32A3.7 3.7 0 0 1 78.88 95.55L75.51 98.92A3.7 3.7 0 0 1 70.28 98.92Z" />
      <path d="M19.2 47.84L1.08 29.72A3.7 3.7 0 0 1 1.08 24.49L4.45 21.12A3.7 3.7 0 0 1 9.68 21.12L27.8 39.24Z" />
      <path d="M1.08 70.28L39.24 32.12L47.84 40.72L9.68 78.88A3.7 3.7 0 0 1 4.45 78.88L1.08 75.51A3.7 3.7 0 0 1 1.08 70.28Z" />
      <path d="M52.16 19.2L70.28 1.08A3.7 3.7 0 0 1 75.51 1.08L78.88 4.45A3.7 3.7 0 0 1 78.88 9.68L60.76 27.8Z" />
    </svg>
  );
}

export function DashboardHeader() {
  return (
    <header className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-line pr-1">
      <div className="flex min-w-0 items-center">
        <div className="flex w-9 shrink-0 items-center justify-center">
          <Link
            href={DASHBOARD_HOME}
            aria-label="Praxis home"
            className={cn(
              "flex size-7 shrink-0 items-center justify-center rounded-[2px]",
              FOCUS_RING,
            )}
          >
            <BrandMark className="size-3.5 shrink-0 text-neutral-400" />
          </Link>
        </div>

        {/* <button type="button" className={cn("flex h-7 cursor-pointer items-center justify-center gap-1.5 rounded-[2px] px-2 hover:bg-surface-hover", FOCUS_RING)}> */}
          {/* PROJECTS PART DO NOT DELETE */}
          {/* <span className="text-sm text-neutral-500">NOUS</span> */}
          {/* <span className="text-xs text-neutral-600">/</span> */}
        {/* </button> */}

        <Suspense fallback={null}>
          <ActiveItemTitle />
        </Suspense>
      </div>

      <div className="flex shrink-0 items-center gap-0.5">
        {/* TODO: replace the placeholder with a live UTC clock. */}
        <button
          type="button"
          className={cn(
            "flex h-7 cursor-pointer items-center justify-center gap-1 rounded-[2px] px-2 font-mono text-[13px] text-neutral-300 hover:bg-surface-hover",
            FOCUS_RING,
          )}
        >
          <span>09:23</span>
          <span className="text-neutral-400">UTC</span>
        </button>

        <IconButton icon={Notification} label="Notifications" />
        <IconButton icon={Wikis} label="Wikis" />
        <IconButton icon={User} label="Account" />
      </div>
    </header>
  );
}
