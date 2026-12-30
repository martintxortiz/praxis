import { Popover } from "@kobalte/core/popover";
import { Show } from "solid-js";
import { Icon } from "@/components/ui/icon";
import { IconButton } from "@/components/ui/icon-button";
import { PanHorizontalIcon, ResetIcon } from "@/components/ui/icons";
import { DIALOG_FIELD, FOCUS_RING, SECTION_HEADER } from "@/components/ui/styles";
import { NumberRow } from "@/features/schematic/panels/fields";
import { cn } from "@/lib/cn";
import { follow } from "@/lib/follow";
import { formatDuration, nextStep, parseDuration, roundTo } from "@/lib/values";
import { clock } from "./clock";
import { durationLabel } from "./labels";
import { keepOpenForPickers, MomentRow } from "./moment-row";
import { DAY, HOUR, MINUTE, SECOND, timeline } from "./timeline";

// The arrows go through these. Any other duration can be typed.
const CHART_DURATIONS = [10 * SECOND, 30 * SECOND, MINUTE, 5 * MINUTE, 15 * MINUTE, HOUR, 6 * HOUR, DAY];
const TIMELINE_DURATIONS = [MINUTE, 10 * MINUTE, HOUR, 6 * HOUR, DAY, 7 * DAY, 30 * DAY];

const readDuration = (text: string) => {
  const seconds = parseDuration(text);
  return seconds !== null && seconds > 0 ? seconds * SECOND : null;
};

function DurationRow(props: { label: string; values: readonly number[]; usual: readonly number[]; canReset?: boolean; onChange: (ms: number) => void }) {
  return (
    <NumberRow
      label={props.label}
      step={SECOND}
      fastStep={10 * SECOND}
      surface={DIALOG_FIELD}
      values={props.values}
      format={(ms) => formatDuration(roundTo(ms / SECOND, ms < 10 * SECOND ? 2 : 0))}
      parse={readDuration}
      next={(ms, direction) => nextStep(props.usual, ms, direction)}
      onChange={([ms]) => props.onChange(ms)}
    >
      <Show when={props.canReset !== undefined}>
        <IconButton icon={ResetIcon} label="Reset" disabled={!props.canReset} onClick={() => timeline.setDuration(null)} />
      </Show>
    </NumberRow>
  );
}

function TimeSettings(props: { charts: readonly number[]; duration: number | null; now: number }) {
  const at = follow(timeline.subscribe, () => timeline.at);
  const length = follow(timeline.subscribe, () => timeline.window.end - timeline.window.start);
  const shownClock = follow(clock.subscribe, () => clock.current);
  return (
    <Popover.Content
      aria-label="Time settings"
      onOpenAutoFocus={(e: Event) => {
        // The popup takes focus so opening it does not highlight one control.
        e.preventDefault();
        if (e.currentTarget instanceof HTMLElement) e.currentTarget.focus();
      }}
      onInteractOutside={keepOpenForPickers}
      class="z-50 flex max-h-[calc(100dvh-3.5rem)] w-92 max-w-[calc(100vw-1rem)] flex-col gap-2 overflow-y-auto rounded-[2px] bg-surface-dialog p-2.5 text-[13px] text-neutral-200 tabular-nums shadow-xl shadow-black/50 outline-none [--color-accent-light:white] [--field-label:4rem]"
    >
      <MomentRow label="Time" times={[at() ?? props.now]} clock={shownClock()} max={timeline.now()} onChange={(time) => timeline.goTo(time)} />
      <h3 class={cn(SECTION_HEADER, "mt-1 rounded-[2px] bg-surface-section")}>Duration</h3>
      <Show when={props.charts.length > 0}>
        <DurationRow
          label="Charts"
          values={props.duration === null ? props.charts : [props.duration]}
          usual={CHART_DURATIONS}
          canReset={props.duration !== null}
          onChange={(ms) => timeline.setDuration(ms)}
        />
      </Show>
      <DurationRow label="Timeline" values={[length()]} usual={TIMELINE_DURATIONS} onChange={(ms) => timeline.setLength(ms)} />
    </Popover.Content>
  );
}

// Shows how much time the charts cover. The popup sets that, the shown moment and the length of the timeline.
export function TimelineMenu(props: { charts: readonly number[]; now: number }) {
  const duration = follow(timeline.subscribe, () => timeline.duration);
  const text = () => {
    const [first, ...others] = duration() === null ? props.charts : [duration()!];
    if (first === undefined) return "";
    return others.every((other) => other === first) ? durationLabel(first) : "Mixed";
  };
  return (
    <Popover placement="top-start" gutter={8}>
      <Popover.Trigger
        aria-label="Time settings"
        title={text() ? `Time settings, charts show ${text()}` : "Time settings"}
        class={cn(
          FOCUS_RING,
          "flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-[2px] px-1.5 text-neutral-300 hover:bg-surface-hover hover:text-neutral-100 data-[expanded]:bg-surface-active data-[expanded]:text-neutral-100",
        )}
      >
        <Icon icon={PanHorizontalIcon} />
        {/* The width stays the same during a zoom, so that the timeline beside it does not move. */}
        <Show when={text()}>
          <span class="w-[7ch] text-left font-mono @max-[460px]:hidden">{text()}</span>
        </Show>
      </Popover.Trigger>
      <Popover.Portal>
        <TimeSettings charts={props.charts} duration={duration()} now={props.now} />
      </Popover.Portal>
    </Popover>
  );
}
