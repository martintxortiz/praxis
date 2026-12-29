import { Popover } from "@kobalte/core/popover";
import type { JSX } from "@solidjs/web";
import { createSignal, createUniqueId, onCleanup, Show } from "solid-js";
import { FieldRow, type Option } from "@/components/ui/form-controls";
import { IconButton } from "@/components/ui/icon-button";
import { PanHorizontalIcon } from "@/components/ui/icons";
import { SelectControl } from "@/components/ui/select-control";
import { DIALOG_FIELD, SECTION_HEADER } from "@/components/ui/styles";
import type { TimeSpan } from "@/features/channels/history";
import { NumberRow } from "@/features/schematic/panels/fields";
import { cn } from "@/lib/cn";
import { clamp, formatDuration, nextStep, parseDuration, parseNumber, roundTo } from "@/lib/values";
import { clockOrigin, editableMoment, momentLabel, parseMoment } from "./labels";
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
const SHOW_SECONDS = 500;
// Step sizes cover zoomed windows below 10 minutes and the standard timeline ranges.
const WINDOW_SIZES: readonly number[] = [30 * SECOND, MINUTE, 5 * MINUTE, ...RANGES];

const Heading = (props: { children: JSX.Element }) => (
  <h3 class={cn(SECTION_HEADER, "mt-2 rounded-[2px] bg-surface-section first:mt-0")}>{props.children}</h3>
);

// Long windows round to whole minutes so zoomed spans stay readable.
const lengthText = (ms: number) => formatDuration(Math.round(ms / (ms < HOUR ? SECOND : MINUTE)) * (ms < HOUR ? 1 : 60));
const readLength = (text: string) => {
  const seconds = parseDuration(text);
  return seconds !== null && seconds > 0 ? seconds * SECOND : null;
};

const readSettings = () => ({
  span: timeline.window,
  followsNow: timeline.followsNow,
  clock: timeline.clock,
  speed: timeline.speed,
});

function TimelineSettings() {
  const id = createUniqueId();
  const [settings, setSettings] = createSignal(readSettings());
  onCleanup(timeline.subscribe(() => setSettings(readSettings())));

  // Displayed bounds pause while a text field has focus so live ticks keep text selection intact.
  const [held, setHeld] = createSignal<TimeSpan | null>(null);
  const span = () => held() ?? settings().span;
  const length = () => settings().span.end - settings().span.start;
  // Arrow buttons step to round clock boundaries scaled to the window length. Dragging uses finer steps.
  const roundStep = () => (length() > 6 * HOUR ? HOUR : length() > 10 * MINUTE ? MINUTE : SECOND);
  const dragStep = () => Math.max(SECOND, roundStep() / 60);
  const nextRound = (time: number, direction: 1 | -1, clock: Clock = settings().clock) => {
    const step = roundStep();
    const origin = clockOrigin(clock, time);
    const steps = (time - origin) / step;
    return (direction > 0 ? Math.floor(steps) + 1 : Math.ceil(steps) - 1) * step + origin;
  };
  const momentText = (time: number) => editableMoment(time, settings().clock);
  const edit = (change: () => void) => {
    change();
    if (held()) setHeld(timeline.window);
  };
  const setWindowMode = (mode: WindowMode) => {
    if (mode === "realtime") {
      edit(() => timeline.goLive());
      return;
    }
    const now = timeline.now();
    const end = Math.min(Math.floor(now / SECOND) * SECOND, now - 1);
    edit(() => timeline.setEnd(end));
  };
  const setClock = (mode: Clock["mode"]) =>
    mode === "mission" && settings().clock.zero === null ? timeline.setClock("mission", timeline.at ?? timeline.now()) : timeline.setClock(mode);

  return (
    <Popover.Content
      aria-label="Timeline settings"
      onOpenAutoFocus={(e: Event) => {
        // The popup takes focus so opening it does not highlight one control.
        e.preventDefault();
        if (e.currentTarget instanceof HTMLElement) e.currentTarget.focus();
      }}
      onInteractOutside={(e: CustomEvent<{ originalEvent: Event }>) => {
        // Keeps the settings popup open while choosing from a nested combobox listbox.
        const target = e.detail.originalEvent.target;
        if (target instanceof Element && target.closest("[role=listbox]")) e.preventDefault();
      }}
      onFocusIn={(e: FocusEvent) => setHeld(e.target instanceof HTMLInputElement && e.target.type === "text" ? settings().span : null)}
      onFocusOut={() => setHeld(null)}
      class="z-50 flex w-72 max-w-[calc(100vw-1rem)] flex-col gap-2 rounded-[2px] bg-surface-dialog p-2.5 text-[13px] text-neutral-200 tabular-nums shadow-xl shadow-black/50 outline-none [--color-accent-light:white] [--field-label:3.5rem]"
    >
      <Heading>Window</Heading>
      <FieldRow label="Mode" id={`${id}-window`}>
        <SelectControl
          id={`${id}-window`}
          label="Window mode"
          options={WINDOW_MODES}
          value={settings().followsNow ? "realtime" : "fixed"}
          surface={DIALOG_FIELD}
          onChange={setWindowMode}
        />
      </FieldRow>
      <Show
        when={settings().followsNow}
        fallback={
          <>
            <NumberRow
              label="Start"
              step={dragStep()}
              fastStep={roundStep()}
              surface={DIALOG_FIELD}
              values={[span().start]}
              format={momentText}
              parse={(text) => parseMoment(text, settings().clock, span().start)}
              next={(time, direction) => nextRound(time, direction)}
              onChange={([time]) => edit(() => timeline.setStart(time))}
            />
            <NumberRow
              label="End"
              step={dragStep()}
              fastStep={roundStep()}
              surface={DIALOG_FIELD}
              values={[span().end]}
              format={momentText}
              parse={(text) => parseMoment(text, settings().clock, span().end)}
              next={(time, direction) => nextRound(time, direction)}
              onChange={([time]) => edit(() => timeline.setEnd(Math.min(time, timeline.now() - 1)))}
            />
          </>
        }
      >
        <NumberRow
          label="Size"
          step={roundStep()}
          fastStep={roundStep() * 10}
          surface={DIALOG_FIELD}
          values={[length()]}
          format={lengthText}
          parse={readLength}
          next={(value, direction) => nextStep(WINDOW_SIZES, value, direction)}
          onChange={([value]) => edit(() => timeline.setRange(value))}
        />
      </Show>

      <Heading>Playback</Heading>
      <NumberRow
        label="Speed"
        unit="×"
        step={0.1}
        fastStep={1}
        surface={DIALOG_FIELD}
        values={[settings().speed]}
        parse={(text) => parseNumber(text.replace(/[×x]\s*$/i, ""))}
        next={(value, direction) => nextStep(SPEEDS, value, direction)}
        onChange={([value]) => timeline.setSpeed(clamp(roundTo(value, 1), SPEEDS[0], SPEEDS[SPEEDS.length - 1]))}
      />

      <Heading>Clock</Heading>
      <FieldRow label="Mode" id={`${id}-clock`}>
        <SelectControl
          id={`${id}-clock`}
          label="Clock mode"
          options={CLOCK_OPTIONS}
          value={settings().clock.mode}
          surface={DIALOG_FIELD}
          onChange={setClock}
        />
      </FieldRow>
      <Show when={settings().clock.mode === "mission" ? settings().clock.zero : null}>
        {(zero) => (
          <NumberRow
            label="T0"
            step={dragStep()}
            fastStep={roundStep()}
            surface={DIALOG_FIELD}
            values={[zero()]}
            format={(time) => momentLabel(time, SHOW_SECONDS)}
            parse={(text) => parseMoment(text, UTC, zero())}
            next={(time, direction) => nextRound(time, direction, UTC)}
            onChange={([time]) => timeline.setClock("mission", time)}
          />
        )}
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
        <TimelineSettings />
      </Popover.Portal>
    </Popover>
  );
}
