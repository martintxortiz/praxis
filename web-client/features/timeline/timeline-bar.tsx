import { createSignal, onSettled, Show } from "solid-js";
import { IconButton } from "@/components/ui/icon-button";
import { PauseIcon, PlayIcon, SkipBackIcon, SkipForwardIcon } from "@/components/ui/icons";
import { SelectControl } from "@/components/ui/select-control";
import { FOCUS_RING } from "@/components/ui/styles";
import { telemetry } from "@/features/channels/telemetry";
import { cn } from "@/lib/cn";
import { follow } from "@/lib/follow";
import { clamp } from "@/lib/values";
import { clock } from "./clock";
import { durationLabel, momentLabel } from "./labels";
import { STEP_MS, timelineShortcut } from "./shortcuts";
import { TimeRange } from "./time-range";
import { SPEEDS, timeline } from "./timeline";

const MAX_FRAME_MS = 1000;
const SHOW_MS = 1;

const SPEED_OPTIONS = SPEEDS.map((speed) => ({ value: `${speed}`, label: `${speed}×` }));

// Moves a replay on, frame by frame, and calls `tick` each second while nothing plays.
function runTimeline(tick: () => void): () => void {
  let last = performance.now();
  let frame: number | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const step = (time: number) => {
    // The frame stays registered while advance notifies, so that no second loop starts.
    timeline.advance(clamp(time - last, 0, MAX_FRAME_MS));
    last = time;
    if (frame !== null) frame = requestAnimationFrame(step);
  };
  const schedule = () => {
    timer = setTimeout(() => {
      tick();
      schedule();
    }, 1000 - (timeline.now() % 1000));
  };
  const update = () => {
    tick();
    const isPlaying = timeline.isPlaying && !document.hidden;
    if (isPlaying && frame === null) {
      last = performance.now();
      frame = requestAnimationFrame(step);
    } else if (!isPlaying && frame !== null) {
      cancelAnimationFrame(frame);
      frame = null;
    }
    clearTimeout(timer);
    if (!isPlaying && !document.hidden) schedule();
  };
  const stopTimeline = timeline.subscribe(update);
  document.addEventListener("visibilitychange", update);
  update();
  return () => {
    stopTimeline();
    document.removeEventListener("visibilitychange", update);
    if (frame !== null) cancelAnimationFrame(frame);
    clearTimeout(timer);
  };
}

// The line that covers the range. Its handle is the shown moment, and every chart marks the time under the pointer.
function Scrubber(props: { range: { readonly start: number; readonly end: number }; at: number | null; isConnected: boolean }) {
  let track!: HTMLDivElement;
  const [hasPointer, setHasPointer] = createSignal(false);
  const [isDragging, setDragging] = createSignal(false);
  const pointed = follow(timeline.onPoint, () => timeline.pointed);
  const shownClock = follow(clock.subscribe, () => clock.current);
  const moment = () => props.at ?? props.range.end;
  const percentOf = (time: number) => `${clamp((time - props.range.start) / (props.range.end - props.range.start), 0, 1) * 100}%`;
  const mark = () => {
    const time = pointed();
    return time !== null && time >= props.range.start && time <= props.range.end ? percentOf(time) : null;
  };

  const timeUnder = (e: PointerEvent) => {
    const { left, width } = track.getBoundingClientRect();
    const { start, end } = props.range;
    return start + clamp((e.clientX - left) / Math.max(1, width), 0, 1) * (end - start);
  };
  const move = (e: PointerEvent) => {
    if (!e.isPrimary) return;
    const time = timeUnder(e);
    setHasPointer(true);
    timeline.point(isDragging() ? null : time);
    if (isDragging()) timeline.goTo(time);
  };
  const leave = () => {
    setHasPointer(false);
    timeline.point(null);
  };

  return (
    <div
      ref={(element) => (track = element)}
      role="slider"
      tabindex={0}
      aria-label="Time"
      aria-valuemin={Math.round(props.range.start)}
      aria-valuemax={Math.round(props.range.end)}
      aria-valuenow={Math.round(clamp(moment(), props.range.start, props.range.end))}
      aria-valuetext={props.at === null ? (props.isConnected ? "Live" : "Offline") : momentLabel(props.at, SHOW_MS, shownClock())}
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary) return;
        track.setPointerCapture(e.pointerId);
        setDragging(true);
        timeline.goTo(timeUnder(e));
      }}
      onPointerMove={move}
      onPointerLeave={() => !isDragging() && leave()}
      onLostPointerCapture={() => {
        setDragging(false);
        leave();
      }}
      onKeyDown={(e) => {
        const action = timelineShortcut(e);
        if (!action) return;
        e.preventDefault();
        action();
      }}
      class="group relative h-4 cursor-pointer touch-none outline-none"
    >
      <div class="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 bg-neutral-600 group-focus-visible:outline-1 group-focus-visible:outline-neutral-50" />
      <Show when={mark()}>
        {(left) => <span style={{ left: left() }} class="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-reading" />}
      </Show>
      <span style={{ left: percentOf(moment()) }} class="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-neutral-50" />
      {/* The time beside the buttons already follows a drag. */}
      <Show when={hasPointer() && !isDragging() && mark()}>
        {(left) => (
          <span
            style={{ left: left() }}
            class="pointer-events-none absolute bottom-full z-20 mb-1 -translate-x-1/2 rounded-[2px] bg-popup px-2 py-1 font-mono text-[13px] text-neutral-100 ring-1 ring-line-strong shadow-lg shadow-shade"
          >
            {momentLabel(pointed() ?? 0, SHOW_MS, shownClock())}
          </span>
        )}
      </Show>
    </div>
  );
}

export function TimelineBar() {
  const [range, setRange] = createSignal(timeline.window, { equals: (a, b) => a.start === b.start && a.end === b.end });
  const [now, setNow] = createSignal(timeline.now());
  const at = follow(timeline.subscribe, () => timeline.at);
  const isPaused = follow(timeline.subscribe, () => !timeline.isLive && !timeline.isPlaying);
  const speed = follow(timeline.subscribe, () => timeline.speed);
  const isConnected = follow(telemetry.onStateChange, () => telemetry.state() === "connected");
  const isLive = () => at() === null;

  onSettled(() => {
    const hide = timeline.show();
    const stop = runTimeline(() => {
      setNow(Math.floor(timeline.now() / 1000) * 1000);
      setRange(timeline.window);
    });
    return () => {
      stop();
      hide();
    };
  });

  return (
    <section
      aria-label="Timeline"
      class="@container shrink-0 border-t border-line px-2 pt-1 pb-0.5 text-[13px] whitespace-nowrap text-neutral-400 tabular-nums select-none [--color-accent-light:var(--color-neutral-50)]"
    >
      <Scrubber range={range()} at={at()} isConnected={isConnected()} />
      <div class="grid grid-cols-[1fr_auto_1fr] items-center">
        <div class="-ml-1.5 flex">
          <TimeRange now={now()} />
        </div>
        <div class="flex gap-1">
          <IconButton icon={SkipBackIcon} label="Back 100 ms" onClick={() => timeline.step(-STEP_MS)} />
          <IconButton
            icon={isPaused() ? PlayIcon : PauseIcon}
            label={isPaused() ? "Play" : "Pause"}
            title={isPaused() ? "Play (Space)" : "Pause (Space)"}
            onClick={() => timeline.togglePlaying()}
            class="text-neutral-50"
          />
          <IconButton icon={SkipForwardIcon} label="Forward 100 ms" disabled={isLive()} onClick={() => timeline.step(STEP_MS)} />
        </div>
        <div class="-mr-1.5 flex items-center justify-end gap-1">
          <Show when={!isLive()} fallback={<span class={cn("px-1.5", isConnected() && "text-neutral-100")}>{isConnected() ? "Live" : "Offline"}</span>}>
            <div title="Speed" class="w-17 @max-[360px]:hidden">
              <SelectControl
                label="Speed"
                options={SPEED_OPTIONS}
                value={`${speed()}`}
                surface="rounded-[2px] hover:bg-surface-hover"
                onChange={(value) => timeline.setSpeed(Number(value))}
              />
            </div>
            <button
              type="button"
              title={`${durationLabel(Math.max(0, now() - (at() ?? now())))} behind, Shift+L`}
              onClick={() => timeline.goLive()}
              class={cn(FOCUS_RING, "h-6 cursor-pointer rounded-[2px] bg-accent px-2.5 text-white hover:brightness-110")}
            >
              Go live
            </button>
          </Show>
        </div>
      </div>
    </section>
  );
}
