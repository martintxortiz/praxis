import { ErrorFilled, Renew } from "@carbon/icons-react";
import { cn } from "@/lib/cn";
import { BUTTON } from "./styles";

/**
 * Takes the place of something that could not be shown. With `onRetry` it is a failure: a red icon, and a button to try again.
 * Without it nothing is broken, such as when a page does not exist, and the icon is grey.
 */
export const ErrorMessage = ({ text, onRetry }: { text: string; onRetry?: () => void }) => (
  <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-3 px-4 text-center">
    <div className={cn("flex size-8 items-center justify-center rounded-[2px] text-white", onRetry ? "bg-danger" : "bg-surface-raised")}>
      <ErrorFilled size={16} aria-hidden="true" />
    </div>
    <p className="text-[13px] font-medium text-neutral-200">{text}</p>
    {onRetry && (
      <button type="button" onClick={onRetry} className={cn(BUTTON, "gap-1.5")}>
        <Renew size={16} aria-hidden="true" className="shrink-0" />
        Retry
      </button>
    )}
  </div>
);
