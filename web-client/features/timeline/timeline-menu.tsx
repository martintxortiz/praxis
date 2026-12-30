import { Popover } from "@kobalte/core/popover";
import type { JSX } from "@solidjs/web";
import { createUniqueId, Show } from "solid-js";
import { FieldRow, type Option } from "@/components/ui/form-controls";
import { IconButton } from "@/components/ui/icon-button";
import { PanHorizontalIcon } from "@/components/ui/icons";
import { SelectControl } from "@/components/ui/select-control";
import { DIALOG_FIELD, SECTION_HEADER } from "@/components/ui/styles";
import { NumberRow } from "@/features/schematic/panels/fields";
import { cn } from "@/lib/cn";
import { follow } from "@/lib/follow";
import { formatDuration, nextStep, parseDuration, parseNumber, roundTo } from "@/lib/values";
import { MomentRow } from "./moment-row";
import { HOUR, MINUTE, RANGES, SECOND, SPEEDS, timeline, UTC, type Clock } from "./timeline";

type WindowMode = "realtime" | "fixed";

const WINDOW_MODES: readonly Option<WindowMode>[] = [
  { value: "realtime", label: "Real-time" },
  { value: "fixed", label: "Fixed" },
];
const CLOCK_OPTIONS: readonly Option<Clock["mode"]>[] = [
  { value: "utc", label: "UTC" },
  { value: "local", label: "Local" },
  { value: "mission", label: "Mission" },
];
// Step sizes cover zoomed windows below 10 minutes and the standard timeline ranges.
const WINDOW_SIZES: readonly number[] = [10 * SECOND, 20 * SECOND, 30 * SECOND, MINUTE, 5 * MINUTE, ...RANGES];

const Heading = (props: { children: JSX.Element }) => (
  <h3 class={cn(SECTION_HEADER, "mt-2 rounded-[2px] bg-surface-section first:mt-0")}>{props.children}</h3>
);

const lengthText = (ms: number) => formatDuration(Math.round(ms / SECOND));
const readLength = (text: string) => {
  const seconds = parseDuration(text);
  return seconds !== null && seconds > 0 ? seconds * SECOND : null;
};

function TimelineSettings(props: { length: number }) {
  const id = createUniqueId();
  const fixed = follow(timeline.subscribe, () => (timeline.isLive ? null : timeline.window));
  const clock = follow(timeline.subscribe, () => timeline.clock);
  const speed = follow(timeline.subscribe, () => timeline.speed);
  const roundStep = () => (props.length > 6 * HOUR ? HOUR : props.length > 10 * MINUTE ? MINUTE : SECOND);
  const setClock = (mode: Clock["mode"]) =>
    mode === "mission" && clock().zero === null ? timeline.setClock("mission", timeline.at ?? timeline.now()) : timeline.setClock(mode);

  return (
    <Popover.Content
      aria-label="Timeline settings"
      onOpenAutoFocus={(e: Event) => {
        // The popup takes focus so opening it does not highlight one control.
        e.preventDefault();
        if (e.currentTarget instanceof HTMLElement) e.currentTarget.focus();
      }}
      onInteractOutside={(e: CustomEvent<{ originalEvent: Event }>) => {
        // Keeps the settings popup open while using a nested picker.
        const target = e.detail.originalEvent.target;
        if (target instanceof Element && target.closest("[role=listbox], [data-time-picker]")) e.preventDefault();
      }}
      class="z-50 flex max-h-[calc(100dvh-3.5rem)] w-92 max-w-[calc(100vw-1rem)] flex-col gap-2 overflow-y-auto rounded-[2px] bg-surface-dialog p-2.5 text-[13px] text-neutral-200 tabular-nums shadow-xl shadow-black/50 outline-none [--color-accent-light:white] [--field-label:3.5rem]"
    >
      <Heading>Window</Heading>
      <FieldRow label="Mode" id={`${id}-window`}>
        <SelectControl
          id={`${id}-window`}
          label="Window mode"
          options={WINDOW_MODES}
          value={fixed() ? "fixed" : "realtime"}
          surface={DIALOG_FIELD}
          onChange={(mode) => (mode === "realtime" ? timeline.goLive() : timeline.pause())}
        />
      </FieldRow>
      <Show when={fixed()}>
        {(span) => (
          <>
            <MomentRow label="Start" time={span().start} clock={clock()} max={timeline.now()} onChange={(time) => timeline.setStart(time)} />
            <MomentRow label="End" time={span().end} clock={clock()} max={timeline.now()} onChange={(time) => timeline.setEnd(time)} />
          </>
        )}
      </Show>
      <NumberRow
        label="Size"
        step={roundStep()}
        fastStep={roundStep() * 10}
        surface={DIALOG_FIELD}
        values={[props.length]}
        format={lengthText}
        parse={readLength}
        next={(value, direction) => nextStep(WINDOW_SIZES, value, direction)}
        onChange={([value]) => timeline.setRange(value)}
      />

      <Heading>Playback</Heading>
      <NumberRow
        label="Speed"
        unit="×"
        step={0.1}
        fastStep={1}
        surface={DIALOG_FIELD}
        values={[speed()]}
        parse={(text) => parseNumber(text.replace(/[×x]\s*$/i, ""))}
        next={(value, direction) => nextStep(SPEEDS, value, direction)}
        onChange={([value]) => timeline.setSpeed(roundTo(value, 1))}
      />

      <Heading>Clock</Heading>
      <FieldRow label="Mode" id={`${id}-clock`}>
        <SelectControl
          id={`${id}-clock`}
          label="Clock mode"
          options={CLOCK_OPTIONS}
          value={clock().mode}
          surface={DIALOG_FIELD}
          onChange={setClock}
        />
      </FieldRow>
      <Show when={clock().mode === "mission"}>
        <MomentRow label="T0" time={clock().zero!} clock={UTC} onChange={(time) => timeline.setClock("mission", time)} />
        <p class="px-2 text-neutral-400">Enter dates and times in UTC.</p>
      </Show>
    </Popover.Content>
  );
}

// Timeline settings popup for window range, replay speed, and clock display.
export function TimelineMenu(props: { length: number }) {
  return (
    <Popover placement="top-start" gutter={8}>
      <Popover.Trigger
        as={IconButton}
        icon={PanHorizontalIcon}
        label="Timeline settings"
        title={`Timeline settings, ${lengthText(props.length)} shown`}
        class="data-[expanded]:bg-surface-active data-[expanded]:text-neutral-100"
      />
      <Popover.Portal>
        <TimelineSettings length={props.length} />
      </Popover.Portal>
    </Popover>
  );
}
