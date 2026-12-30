import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js";
import { Icon } from "@/components/ui/icon";
import { IconButton } from "@/components/ui/icon-button";
import { ConnectionSignalIcon, ConnectionSignalOffIcon, PageLastIcon, PauseIcon, PlayIcon } from "@/components/ui/icons";
import { SelectControl } from "@/components/ui/select-control";
import { FOCUS_RING } from "@/components/ui/styles";
import type { TimeSpan } from "@/features/channels/history";
import { telemetry } from "@/features/channels/telemetry";
import { lineHeightOf, wheelZoomFactor } from "@/features/schematic/editing/viewport";
import { cn } from "@/lib/cn";
import { follow } from "@/lib/follow";
import { clamp } from "@/lib/values";
import { clock } from "./clock";
import { durationLabel, momentLabel } from "./labels";
import { halfWidth, LETTER_PIXELS, rulerOf } from "./ruler";
import { timelineShortcut } from "./shortcuts";
import { SPEEDS, timeline } from "./timeline";
import { TimelineMenu } from "./timeline-menu";

const MAX_FRAME_MS = 1000;
const HANDLE_RADIUS = 2;
const EDGE_PIXELS = 5;
const SHOW_SECONDS = 500;
const NOTE_PADDING_PIXELS = 16;
const NOTE_GAP_PIXELS = 8;

const SPEED_OPTIONS = SPEEDS.map((speed) => ({ value: `${speed}`, label: `${speed}×` }));

function LiveButton(props: { live: boolean; connected: boolean; behind: string }) {
  const look = () => {
    if (!props.live) return { icon: PageLastIcon, label: "Go live" };
    return props.connected ? { icon: ConnectionSignalIcon, label: "Live" } : { icon: ConnectionSignalOffIcon, label: "Offline" };
  };
  return (
    <button
      type="button"
      title={props.live ? undefined : `${props.behind} behind live`}
      onClick={() => timeline.goLive()}
      class={cn(
        FOCUS_RING,
        // The width stays the same for each text, so that the timeline beside it does not move.
        "flex h-7 w-20 shrink-0 cursor-pointer items-center gap-2 rounded-[2px] px-1.5 hover:bg-surface-hover @max-[460px]:w-7",
        props.live && !props.connected ? "text-neutral-400" : "text-white",
      )}
    >
      <Icon icon={look().icon} />
      <span class="@max-[460px]:sr-only">{look().label}</span>
    </button>
  );
}

interface Shown {
  readonly start: number;
  readonly end: number;
  readonly width: number;
}

// The timeline moves the moment that the workspace shows. `charts` has the saved duration of each chart that can be zoomed, in milliseconds.
export function TimelineBar(props: { charts: readonly number[] }) {
  let track!: HTMLDivElement;
  let width = 1;
  let drag: ((time: number) => void) | null = null;
  let syncActivity = () => {};
  const [shown, setShown] = createSignal<Shown>(
    { ...timeline.window, width },
    { equals: (a, b) => a.start === b.start && a.end === b.end && a.width === b.width },
  );
  const [pointer, setPointer] = createSignal<number | null>(null);
  const [isOnEdge, setOnEdge] = createSignal(false);
  const [now, setNow] = createSignal(timeline.now());
  const at = follow(timeline.subscribe, () => timeline.at);
  const isPaused = follow(timeline.subscribe, () => !timeline.isLive && !timeline.isPlaying);
  const speed = follow(timeline.subscribe, () => timeline.speed);
  const duration = follow(timeline.subscribe, () => timeline.duration);
  const shownClock = follow(clock.subscribe, () => clock.current);
  const connected = follow(telemetry.onStateChange, () => telemetry.state() === "connected");
  // The part of the timeline under a Shift drag. The charts show it on release.
  const [marked, setMarked] = createSignal<TimeSpan | null>(null);
  const live = () => at() === null;

  // The longest time that a chart shows. The timeline is never shorter when that time changes.
  const charted = createMemo(() => (props.charts.length > 0 ? (duration() ?? Math.max(...props.charts)) : 0));
  createEffect(charted, (ms) => {
    const { start, end } = timeline.window;
    if (ms > end - start) timeline.setLength(ms);
  });

  const msPerPixel = () => (shown().end - shown().start) / shown().width;
  const xOf = (time: number) => (time - shown().start) / msPerPixel();
  const timeAt = (x: number) => shown().start + x * msPerPixel();
  const moment = () => at() ?? shown().end;
  const playhead = () => xOf(moment());
  const band = () => {
    const span = marked() ?? (charted() > 0 ? { start: moment() - charted(), end: moment() } : null);
    if (!span) return null;
    const left = Math.max(0, xOf(span.start));
    return { left, width: Math.max(0, xOf(span.end) - left) };
  };
  const behind = () => durationLabel(Math.max(0, now() - (at() ?? now())));

  const ruler = createMemo(() => rulerOf(shown(), shownClock()));
  // The shown moment stands beside its handle. It is on the left only when it does not fit on the right.
  const note = createMemo(() => {
    const current = at();
    if (current === null || marked()) return null;
    const text = momentLabel(current, SHOW_SECONDS, shownClock());
    const size = text.length * LETTER_PIXELS + NOTE_PADDING_PIXELS;
    const x = playhead();
    const left = x + size <= shown().width ? x : Math.max(0, x - size);
    return { text, left, right: left + size };
  });
  // The labels and ticks of the ruler make room for the note.
  const isCovered = (x: number, half = 0) => {
    const own = note();
    return own !== null && x + half > own.left - NOTE_GAP_PIXELS && x - half < own.right + NOTE_GAP_PIXELS;
  };

  onSettled(() => {
    const hide = timeline.show();
    width = Math.max(1, track.clientWidth);
    let last = performance.now();
    let frame: number | null = null;
    let tickTimer: ReturnType<typeof setTimeout> | undefined;

    const syncView = () => {
      setNow(Math.floor(timeline.now() / 1000) * 1000);
      if (!drag) setShown({ ...timeline.window, width });
    };

    const stopLoop = () => {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
    };

    const step = (frameTime: number) => {
      if (document.hidden || !timeline.isPlaying || drag) return stopLoop();
      // Keep the frame registered while advance notifies updateActivity so it cannot start another loop.
      timeline.advance(clamp(frameTime - last, 0, MAX_FRAME_MS));
      last = frameTime;
      if (frame !== null) frame = requestAnimationFrame(step);
    };

    const scheduleTick = () => {
      clearTimeout(tickTimer);
      tickTimer = undefined;
      if (document.hidden || timeline.isPlaying) return;
      tickTimer = setTimeout(
        () => {
          syncView();
          scheduleTick();
        },
        1000 - (timeline.now() % 1000),
      );
    };

    const updateActivity = () => {
      syncView();
      if (document.hidden) {
        stopLoop();
        clearTimeout(tickTimer);
        tickTimer = undefined;
        return;
      }
      if (timeline.isPlaying && !drag) {
        clearTimeout(tickTimer);
        tickTimer = undefined;
        if (frame === null) {
          last = performance.now();
          frame = requestAnimationFrame(step);
        }
      } else {
        stopLoop();
        scheduleTick();
      }
    };

    const resizeObserver = new ResizeObserver(([entry]) => {
      width = Math.max(1, entry.contentRect.width);
      syncView();
    });
    resizeObserver.observe(track);
    const stopTimeline = timeline.subscribe(updateActivity);
    document.addEventListener("visibilitychange", updateActivity);
    track.addEventListener("wheel", handleWheel, { passive: false });
    syncActivity = updateActivity;
    updateActivity();

    return () => {
      syncActivity = () => {};
      stopLoop();
      clearTimeout(tickTimer);
      resizeObserver.disconnect();
      stopTimeline();
      document.removeEventListener("visibilitychange", updateActivity);
      track.removeEventListener("wheel", handleWheel);
      hide();
    };
  });

  const preview = createMemo(() => {
    const x = pointer();
    if (x === null) return null;
    const span = marked();
    if (span) return { x, label: durationLabel(span.end - span.start), detail: "" };
    if (isOnEdge()) return { x, label: durationLabel(charted()), detail: "" };
    const time = timeAt(x);
    return { x, label: momentLabel(time, msPerPixel(), shownClock()), detail: `${durationLabel(Math.max(0, now() - time))} ago` };
  });

  const pointerX = (e: MouseEvent) => clamp(e.clientX - track.getBoundingClientRect().left, 0, shown().width);
  // The left edge of the band changes how much time the charts show. Next to the handle there is no room for it.
  const isAtEdge = (x: number) => {
    const own = band();
    return own !== null && own.width > EDGE_PIXELS * 3 && own.left > 0 && Math.abs(x - own.left) <= EDGE_PIXELS;
  };

  const press = (e: PointerEvent) => {
    if (e.button !== 0 || !e.isPrimary || drag) return;
    track.setPointerCapture(e.pointerId);
    const x = pointerX(e);
    setPointer(x);
    const start = timeAt(x);
    const end = moment();
    if (isAtEdge(x)) drag = (time) => timeline.setDuration(end - time);
    else if (e.shiftKey && props.charts.length > 0) drag = (to) => setMarked({ start: Math.min(start, to), end: Math.max(start, to) });
    else {
      drag = (time) => timeline.goTo(time);
      drag(start);
    }
  };
  const move = (e: PointerEvent) => {
    if (!e.isPrimary) return;
    const x = pointerX(e);
    setPointer(x);
    if (drag) drag(timeAt(x));
    else setOnEdge(isAtEdge(x));
  };
  const release = () => {
    drag = null;
    const span = marked();
    setMarked(null);
    if (span && span.end > span.start) {
      timeline.setDuration(span.end - span.start);
      timeline.goTo(span.end);
    }
    setPointer(null);
    setOnEdge(false);
    syncActivity();
  };

  function handleWheel(e: WheelEvent) {
    e.preventDefault();
    if (drag) return;
    const isSideways = e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY);
    if (isSideways) timeline.pan((e.deltaX || e.deltaY) * lineHeightOf(e) * msPerPixel());
    else timeline.zoom(wheelZoomFactor(e));
  }

  const handleKey = (e: KeyboardEvent) => {
    const action = timelineShortcut(e);
    if (!action) return;
    e.preventDefault();
    action();
  };

  return (
    <section
      aria-label="Timeline"
      class="@container h-9.25 shrink-0 border-t border-line text-[13px] whitespace-nowrap text-neutral-400 tabular-nums select-none [--color-accent-light:white]"
    >
      <div class="flex h-full items-center gap-1 px-1">
        <IconButton
          icon={isPaused() ? PlayIcon : PauseIcon}
          label={isPaused() ? "Play" : "Pause"}
          title={isPaused() ? "Play (Space)" : "Pause (Space)"}
          onClick={() => timeline.togglePlaying()}
          class="text-white"
        />
        <div title="Speed" class="w-17 shrink-0 @max-[460px]:hidden">
          <SelectControl
            label="Speed"
            options={SPEED_OPTIONS}
            value={`${speed()}`}
            disabled={live()}
            surface="rounded-[2px] hover:bg-surface-hover disabled:hover:bg-transparent"
            onChange={(value) => timeline.setSpeed(Number(value))}
          />
        </div>
        <TimelineMenu charts={props.charts} now={now()} />
        <div
          ref={(element) => (track = element)}
          role="slider"
          tabindex={0}
          aria-label="Time"
          aria-valuemin={Math.round(shown().start)}
          aria-valuemax={Math.round(shown().end)}
          aria-valuenow={Math.round(clamp(moment(), shown().start, shown().end))}
          aria-valuetext={live() ? (connected() ? "Live" : "Offline") : `${momentLabel(moment(), SHOW_SECONDS, shownClock())}, ${behind()} ago`}
          onPointerDown={press}
          onPointerMove={move}
          onPointerLeave={() => {
            if (!drag) setPointer(null);
          }}
          onLostPointerCapture={release}
          onKeyDown={handleKey}
          class={cn(
            "relative h-7 min-w-0 flex-1 touch-none rounded-[2px] outline-white focus-visible:outline-1",
            isOnEdge() ? "cursor-ew-resize" : "cursor-pointer",
          )}
        >
          <div class="absolute inset-0 overflow-hidden rounded-[2px] bg-surface-hover">
            <Show when={band()}>
              {(span) => <div style={{ left: `${span().left}px`, width: `${span().width}px` }} class="absolute inset-y-0 bg-surface-raised" />}
            </Show>
            <svg aria-hidden="true" class="absolute inset-0 size-full stroke-neutral-600 [shape-rendering:crispEdges]">
              <path d={ruler().ticks.filter((x) => !isCovered(x)).map((x) => `M${x + 0.5} 12v5`).join("")} />
            </svg>
            <For each={ruler().labels.filter(({ x, text }) => !isCovered(x, halfWidth(text)))} keyed={false}>
              {(label) => (
                <span style={{ left: `${label().x}px` }} class="absolute top-0 -translate-x-1/2 font-mono text-[13px] leading-7 text-neutral-300">
                  {label().text}
                </span>
              )}
            </For>
            <Show when={note()}>
              {(own) => (
                <span style={{ left: `${own().left}px` }} class="absolute inset-y-0 px-2 font-mono text-[13px] leading-7 text-white">
                  {own().text}
                </span>
              )}
            </Show>
            <Show when={pointer() !== null}>
              <span style={{ left: `${Math.round(pointer() ?? 0)}px` }} class="absolute inset-y-0 w-px bg-neutral-300" />
            </Show>
            <span
              style={{ left: `${Math.round(clamp(playhead(), HANDLE_RADIUS, shown().width - HANDLE_RADIUS))}px` }}
              class="absolute inset-y-0 w-1 -translate-x-1/2 bg-white"
            />
          </div>
          <Show when={preview()}>
            {(point) => (
              <div
                style={{ transform: `translateX(clamp(0px, ${point().x}px - 50%, ${shown().width}px - 100%))` }}
                class="pointer-events-none absolute bottom-full left-0 z-20 mb-2 flex w-max items-center gap-2 rounded-[2px] bg-surface-raised px-2 py-1 text-[13px] text-neutral-100 shadow-lg"
              >
                <span class="font-mono">{point().label}</span>
                <Show when={point().detail}>
                  <span class="text-neutral-300 @max-[460px]:hidden">{point().detail}</span>
                </Show>
              </div>
            )}
          </Show>
        </div>
        <LiveButton live={live()} connected={connected()} behind={behind()} />
      </div>
    </section>
  );
}
