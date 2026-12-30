import { Popover } from "@kobalte/core/popover";
import { Show } from "solid-js";
import type { Option } from "@/components/ui/form-controls";
import { DIALOG_FIELD, FOCUS_RING, POPUP } from "@/components/ui/styles";
import { ChoiceRow } from "@/features/schematic/panels/fields";
import { clock, UTC, type Clock } from "@/features/timeline/clock";
import { clockParts } from "@/features/timeline/labels";
import { keepOpenForPickers, MomentRow } from "@/features/timeline/moment-row";
import { cn } from "@/lib/cn";
import { follow } from "@/lib/follow";

const MODES: readonly Option<Clock["mode"]>[] = [
  { value: "utc", label: "UTC" },
  { value: "local", label: "Local" },
  { value: "mission", label: "Mission" },
];

const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;

function notify() {
  for (const listener of listeners) listener();
}

function schedule() {
  clearTimeout(timer);
  timer = undefined;
  if (listeners.size === 0 || (typeof document !== "undefined" && document.hidden)) return;
  const delay = 1000 - (Date.now() % 1000);
  timer = setTimeout(() => {
    notify();
    schedule();
  }, delay < 16 ? delay + 1000 : delay);
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && listeners.size > 0) notify();
    schedule();
  });
}

export const onTick = (tick: () => void) => {
  listeners.add(tick);
  if (timer === undefined) schedule();
  return () => {
    listeners.delete(tick);
    if (listeners.size === 0) {
      clearTimeout(timer);
      timer = undefined;
    }
  };
};

// The time now, and the clock that the whole app writes its times with.
export function HeaderClock() {
  const shown = follow(clock.subscribe, () => clock.current);
  const now = follow(onTick, () => Date.now());
  const parts = () => clockParts(now(), 500, shown());
  // A mission clock that is chosen for the first time starts now.
  const choose = (mode: Clock["mode"]) =>
    mode === "mission" ? clock.choose(mode, clock.current.zero ?? Math.floor(Date.now() / 1000) * 1000) : clock.choose(mode);
  return (
    <Popover placement="bottom-end" gutter={8}>
      <Popover.Trigger
        aria-label="Clock"
        title="Clock"
        class={cn(
          FOCUS_RING,
          "flex h-7 cursor-pointer items-center gap-1 rounded-[2px] px-2 font-mono text-[13px] text-neutral-300 tabular-nums hover:bg-surface-hover data-[expanded]:bg-surface-active",
        )}
      >
        {parts().value}
        <Show when={parts().zone}>
          <span class="text-neutral-400">{parts().zone}</span>
        </Show>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          aria-label="Clock"
          onInteractOutside={keepOpenForPickers}
          class={cn(POPUP, "z-50 w-80 max-w-[calc(100vw-1rem)] gap-1.5 bg-surface-dialog p-2 tabular-nums [--field-label:4.5rem]")}
        >
          <ChoiceRow label="Clock" options={MODES} values={[shown().mode]} onChange={choose} />
          <Show when={shown().mode === "mission"}>
            <MomentRow
              label="T0 in UTC"
              times={[shown().zero ?? now()]}
              clock={UTC}
              surface={DIALOG_FIELD}
              onChange={(time) => clock.choose("mission", time)}
            />
          </Show>
        </Popover.Content>
      </Popover.Portal>
    </Popover>
  );
}
