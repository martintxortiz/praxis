import type { CarbonIconType } from "@carbon/icons-react";
import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/cn";
import { FOCUS_RING } from "./styles";

type IconButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: CarbonIconType;
  label: string;
  active?: boolean;
  activeClassName?: string;
};

/**
 * Standard 28px (`size-7`) icon button with Carbon's native 16px icon tier,
 * matching the 28px control height across headers, toolbars, rail, and dialogs.
 */
export function IconButton({ icon: Icon, label, active, activeClassName, className, ...props }: IconButtonProps) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      className={cn(
        "flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[2px] disabled:pointer-events-none disabled:opacity-40",
        FOCUS_RING,
        active ? (activeClassName ?? "bg-surface-active text-neutral-100") : "text-neutral-400 hover:bg-surface-hover hover:text-neutral-100",
        className,
      )}
      {...props}
    >
      <Icon size={16} className="shrink-0" />
    </button>
  );
}
