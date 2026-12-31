import { Popover } from "@kobalte/core/popover";
import { Show } from "solid-js";
import { Icon } from "@/components/ui/icon";
import { CalendarIcon } from "@/components/ui/icons";
import { DIALOG_FIELD, FOCUS_RING } from "@/components/ui/styles";
import { NumberRow } from "@/features/schematic/panels/fields";
import { cn } from "@/lib/cn";
import { follow } from "@/lib/follow";
import { formatDuration, nextStep, parseDuration } from "@/lib/values";
import { clock } from "./clock";
import { momentLabel } from "./labels";
import { keepOpenForPickers, MomentRow } from "./moment-row";
import { DAY, HOUR, MINUTE, SECOND, timeline } from "./timeline";

// The arrows go through these. Any other duration can be typed.
const DURATIONS = [MINUTE, 10 * MINUTE, HOUR, 6 * HOUR, DAY, 7 * DAY, 30 * DAY];

const readDuration = (text: string) => {
  const seconds = parseDuration(text);
  return seconds !== null && seconds > 0 ? seconds * SECOND : null;
};

function TimeRangeFields(props: { now: number }) {
  const at = follow(timeline.subscribe, () => timeline.at);
  const range = follow(timeline.subscribe, () => timeline.window);
  const shownClock = follow(clock.subscribe, () => clock.current);
  // A live range moves along with now.
  const end = () => (at() === null ? props.now : range().end);
  const duration = () => range().end - range().start;
  const start = () => end() - duration();
  return (
    <Popover.Content
      aria-label="Time range"
      onOpenAutoFocus={(e: Event) => {
        // The popup takes focus so opening it does not highlight one control.
        e.preventDefault();
        if (e.currentTarget instanceof HTMLElement) e.currentTarget.focus();
      }}
      onInteractOutside={keepOpenForPickers}
      class="z-50 flex max-h-[calc(100dvh-3.5rem)] w-92 max-w-[calc(100vw-1rem)] flex-col gap-1.5 overflow-y-auto rounded-[2px] bg-surface-dialog p-2 text-[13px] text-neutral-200 tabular-nums shadow-xl shadow-black/50 outline-none [--color-accent-light:white] [--field-label:4rem]"
    >
      <MomentRow label="Time" times={[at() ?? props.now]} clock={shownClock()} max={timeline.now()} onChange={(time) => timeline.goTo(time)} />
      <MomentRow label="Start" times={[start()]} clock={shownClock()} max={timeline.now()} onChange={(time) => timeline.setRange(time, end())} />
      <MomentRow label="End" times={[end()]} clock={shownClock()} max={timeline.now()} onChange={(time) => timeline.setRange(Math.min(start(), time - MINUTE), time)} />
      <NumberRow
        label="Duration"
        step={SECOND}
        fastStep={10 * SECOND}
        surface={DIALOG_FIELD}
        values={[duration()]}
        format={(ms) => formatDuration(Math.round(ms / SECOND))}
        parse={readDuration}
        next={(ms, direction) => nextStep(DURATIONS, ms, direction)}
        onChange={([ms]) => timeline.setRange(end() - ms, end())}
      />
    </Popover.Content>
  );
}

// The shown time, and the popup that sets it and the range of the timeline. The clock in the header already shows the time of a live workspace.
export function TimeRange(props: { now: number }) {
  const at = follow(timeline.subscribe, () => timeline.at);
  const shownClock = follow(clock.subscribe, () => clock.current);
  return (
    <Popover placement="top-start" gutter={8}>
      <Popover.Trigger
        aria-label="Time range"
        title="Time range"
        class={cn(
          FOCUS_RING,
          "flex h-7 min-w-7 cursor-pointer items-center justify-center gap-2 rounded-[2px] px-1.5 text-neutral-400 hover:bg-surface-hover hover:text-neutral-100 data-[expanded]:bg-surface-active data-[expanded]:text-neutral-100",
        )}
      >
        <Icon icon={CalendarIcon} />
        <Show when={at() !== null}>
          <span class="font-mono text-neutral-100">{momentLabel(at() ?? 0, 1, shownClock())}</span>
        </Show>
      </Popover.Trigger>
      <Popover.Portal>
        <TimeRangeFields now={props.now} />
      </Popover.Portal>
    </Popover>
  );
}
