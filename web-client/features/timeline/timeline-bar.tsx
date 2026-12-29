import { createMemo, createSignal, For, onSettled, Show } from "solid-js";
import { IconButton } from "@/components/ui/icon-button";
import { ConnectionSignalIcon, ConnectionSignalOffIcon, PageLastIcon, PauseIcon, PlayIcon } from "@/components/ui/icons";
import type { TimeSpan } from "@/features/channels/history";
import { telemetry } from "@/features/channels/telemetry";
import { lineHeightOf, wheelZoomFactor } from "@/features/schematic/editing/viewport";
import { cn } from "@/lib/cn";
import { follow } from "@/lib/follow";
import { clamp } from "@/lib/values";
import { behindLabel, momentLabel, previewLabel } from "./labels";
import { halfWidth, LETTER_PIXELS, rulerOf } from "./ruler";
import { timeline } from "./timeline";
import { TimelineMenu } from "./timeline-menu";

const MAX_FRAME_MS = 1000;
const NEAR_PIXELS = 5;
const HANDLE_RADIUS = 2;
// The note is the time shown and how far it is behind live. It stands inside the ruler, away from the handle.
const NOTE_SPACE_PIXELS = 24;
const WIDE_NOTE_PIXELS = 640;
const KEY_STEPS = 200;
const SHOW_SECONDS = 500;
const NOTE_GAP_PIXELS = 8;

function LiveButton(props: { live: boolean; connected: boolean }) {
  const look = () => {
    if (!props.live) return { icon: PageLastIcon, label: "Go live" };
    return props.connected ? { icon: ConnectionSignalIcon, label: "Live" } : { icon: ConnectionSignalOffIcon, label: "Offline" };
  };
  return (
    <IconButton
      icon={look().icon}
      label={look().label}
      onClick={() => timeline.goLive()}
      class={props.live && !props.connected ? "" : "text-white"}
    />
  );
}

interface Shown {
  readonly start: number;
  readonly end: number;
  readonly width: number;
  readonly followsNow: boolean;
}

export function TimelineBar() {
  let track!: HTMLDivElement;
  let drag: ((time: number) => void) | null = null;
  let syncActivity = () => {};
  const [shown, setShown] = createSignal<Shown>(
    { ...timeline.window, width: 1, followsNow: timeline.followsNow },
    { equals: (a, b) => a.start === b.start && a.end === b.end && a.width === b.width && a.followsNow === b.followsNow },
  );
  const [pointer, setPointer] = createSignal<number | null>(null);
  const [now, setNow] = createSignal(timeline.now());
  const [at, setAt] = createSignal(timeline.at);
  const [clock, setClock] = createSignal(timeline.clock);
  const [canPause, setCanPause] = createSignal(timeline.isLive || timeline.isPlaying);
  // The part of the line under a Shift drag. The timeline zooms to it on release.
  const [marked, setMarked] = createSignal<TimeSpan | null>(null);
  const connected = follow(telemetry.onStateChange, () => telemetry.state() === "connected");

  const msPerPixel = () => (shown().end - shown().start) / shown().width;
  const xOf = (time: number) => (time - shown().start) / msPerPixel();
  const timeAt = (x: number) => shown().start + x * msPerPixel();
  const behind = createMemo(() => {
    const current = at();
    return current === null ? "" : behindLabel(now() - Math.floor(current / 1000) * 1000);
  });
  const sliderLabel = () => {
    const current = at();
    if (current === null) return connected() ? "Live" : "Offline";
    return `${momentLabel(current, msPerPixel(), clock())}, ${behind()}`;
  };
  const playhead = () => {
    const current = at();
    if (current !== null) return xOf(current);
    // While the page is live, the handle is at now, unless the user moved the ruler to an older time.
    return shown().followsNow ? shown().width : Infinity;
  };
  const ruler = createMemo(() => rulerOf(shown(), clock()));
  const noteTime = createMemo(() => {
    const current = at();
    return current === null ? "" : momentLabel(current, SHOW_SECONDS, clock());
  });
  const noteBehind = () => (shown().width >= WIDE_NOTE_PIXELS ? behind() : "");
  const noteWidth = () => (noteTime().length + noteBehind().length) * LETTER_PIXELS + NOTE_SPACE_PIXELS;
  const hasNote = () => at() !== null && !marked() && shown().width >= noteWidth() * 2;
  // The note changes sides only when the handle reaches it, so that it does not jump back and forth during a drag.
  const isNoteLeft = createMemo<boolean>((wasLeft) => playhead() > (wasLeft ? noteWidth() : shown().width - noteWidth()));
  // The labels and ticks of the ruler make room for the note.
  const isCovered = (x: number, half = 0) => {
    const covered = noteWidth() + NOTE_GAP_PIXELS + half;
    return hasNote() && (isNoteLeft() ? x < covered : x > shown().width - covered);
  };
  const isInView = (x: number) => x >= 0 && x <= shown().width;
  // Keep the preview accurate to a second even when a pixel spans several minutes.
  const readShown = (): Shown => {
    const { start, end } = timeline.window;
    const width = Math.max(1, track.clientWidth);
    if (!timeline.followsNow) return { start, end, width, followsNow: false };
    const step = Math.min(1000, (end - start) / width);
    const right = Math.floor(end / step) * step;
    return { start: right - (end - start), end: right, width, followsNow: true };
  };

  onSettled(() => {
    const hide = timeline.show();
    let last = performance.now();
    let frame: number | null = null;
    let tickTimer: ReturnType<typeof setTimeout> | undefined;

    const tickOrigin = () => {
      const current = timeline.clock;
      return current.mode === "mission" ? current.zero : 0;
    };
    const syncView = () => {
      setAt(timeline.at);
      setClock(timeline.clock);
      setCanPause(timeline.isLive || timeline.isPlaying);
      const origin = tickOrigin();
      setNow(origin + Math.floor((timeline.now() - origin) / 1000) * 1000);
      // The same time stays under each pixel until the pointer is released.
      if (!drag) setShown(readShown());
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
      const delay = 1000 - ((timeline.now() - tickOrigin()) % 1000);
      tickTimer = setTimeout(() => {
        if (!drag) timeline.advance(0);
        syncView();
        scheduleTick();
      }, delay);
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

    const resizeObserver = new ResizeObserver(syncView);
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

  const nearLive = (time: number) => shown().followsNow && time >= shown().end - NEAR_PIXELS * msPerPixel();
  const preview = createMemo(() => {
    const x = pointer();
    if (x === null) return null;
    const span = marked();
    const point = timeAt(x);
    if (!span && nearLive(point)) return { x, label: connected() ? "Live" : "Offline", detail: "" };
    const elapsed = Math.max(shown().end, now()) - point;
    return { x, label: momentLabel(point, msPerPixel(), clock()), detail: previewLabel(elapsed, span) };
  });

  // A scrub sticks to now when it comes close.
  const scrub = (time: number) => (nearLive(time) ? timeline.goLive() : timeline.goTo(time));
  const pointerX = (e: MouseEvent) => clamp(e.clientX - track.getBoundingClientRect().left, 0, shown().width);

  const press = (e: PointerEvent) => {
    if (e.button !== 0 || !e.isPrimary || drag) return;
    track.setPointerCapture(e.pointerId);
    const x = pointerX(e);
    setPointer(x);
    const start = timeAt(x);
    if (e.shiftKey) drag = (to) => setMarked({ start: Math.min(start, to), end: Math.max(start, to) });
    else {
      drag = scrub;
      scrub(start);
    }
  };
  const move = (e: PointerEvent) => {
    if (!e.isPrimary) return;
    const x = pointerX(e);
    setPointer(x);
    drag?.(timeAt(x));
  };
  const release = () => {
    drag = null;
    const span = marked();
    setMarked(null);
    if (span && span.end > span.start) timeline.zoomTo(span.start, nearLive(span.end) ? Infinity : span.end);
    setPointer(null);
    syncActivity();
  };

  function handleWheel(e: WheelEvent) {
    e.preventDefault();
    if (drag) return;
    const isSideways = e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY);
    if (isSideways) timeline.panWindow((e.deltaX || e.deltaY) * lineHeightOf(e) * msPerPixel());
    else timeline.zoomWindow(wheelZoomFactor(e), timeAt(pointerX(e)));
  }

  const handleKey = (e: KeyboardEvent) => {
    const current = at() ?? timeline.now();
    const small = (shown().end - shown().start) / KEY_STEPS;
    const goBy = (ms: number) => timeline.goTo(current + ms);
    const action = {
      ArrowLeft: () => goBy(e.shiftKey ? -small * 10 : -small),
      ArrowRight: () => goBy(e.shiftKey ? small * 10 : small),
      PageUp: () => goBy(small * 20),
      PageDown: () => goBy(-small * 20),
      Home: () => timeline.goTo(shown().start),
      End: () => timeline.goLive(),
      " ": () => timeline.togglePlaying(),
    }[e.key];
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
        <TimelineMenu length={shown().end - shown().start} />
        <IconButton
          icon={canPause() ? PauseIcon : PlayIcon}
          label={canPause() ? "Pause" : "Replay"}
          onClick={() => timeline.togglePlaying()}
          class="text-white"
        />
        <div
          ref={(element) => (track = element)}
          role="slider"
          tabindex={0}
          aria-label="Time shown"
          aria-valuemin={Math.round(shown().start)}
          aria-valuemax={Math.round(shown().end)}
          aria-valuenow={Math.round(clamp(at() ?? shown().end, shown().start, shown().end))}
          aria-valuetext={sliderLabel()}
          onPointerDown={press}
          onPointerMove={move}
          onPointerLeave={() => setPointer(null)}
          onLostPointerCapture={release}
          onKeyDown={handleKey}
          class="relative h-7 min-w-0 flex-1 cursor-pointer touch-none rounded-[2px] outline-white focus-visible:outline-1"
        >
          <div class="absolute inset-0 overflow-hidden rounded-[2px] bg-surface-hover">
            <div style={{ width: `${Math.round(clamp(playhead(), 0, shown().width))}px` }} class="absolute inset-y-0 left-0 bg-surface-control" />
            <Show when={marked()}>
              {(span) => (
                <div
                  style={{ left: `${xOf(span().start)}px`, width: `${xOf(span().end) - xOf(span().start)}px` }}
                  class="absolute inset-y-0 bg-surface-raised-hover"
                />
              )}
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
            <Show when={hasNote()}>
              <span
                class={cn(
                  "absolute inset-y-0 flex gap-2 px-2 text-[13px] leading-7",
                  isNoteLeft() ? "left-0 bg-surface-control" : "right-0 bg-surface-hover",
                )}
              >
                <span class="font-mono text-white">{noteTime()}</span>
                <Show when={noteBehind()}>
                  <span>{noteBehind()}</span>
                </Show>
              </span>
            </Show>
            <Show when={pointer() !== null}>
              <span style={{ left: `${Math.round(pointer() ?? 0)}px` }} class="absolute inset-y-0 w-px bg-neutral-300" />
            </Show>
            <Show when={isInView(playhead())}>
              <span
                style={{ left: `${Math.round(clamp(playhead(), HANDLE_RADIUS, shown().width - HANDLE_RADIUS))}px` }}
                class="absolute inset-y-0 w-1 -translate-x-1/2 bg-white"
              />
            </Show>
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
        <LiveButton live={at() === null} connected={connected()} />
      </div>
    </section>
  );
}
