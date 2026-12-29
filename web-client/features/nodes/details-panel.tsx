import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createSignal, For, onCleanup, onSettled, Show, untrack } from "solid-js";
import { closeSidePanel, RightPanel } from "@/components/page-frame";
import { IconButton } from "@/components/ui/icon-button";
import { ArrowLeftIcon, CloseIcon } from "@/components/ui/icons";
import { OverflowText } from "@/components/ui/overflow-text";
import { PaddedScrollArea, ScrollArea } from "@/components/ui/scroll-area";
import { Spinner } from "@/components/ui/spinner";
import { LoadError, LoadingState } from "@/components/ui/status";
import { createRowsInView, rowsHeight, TREE_ROW } from "@/components/ui/tree-row";
import { LiveValue } from "@/features/channels/command-dialog";
import { STALE_MS } from "@/features/channels/live";
import { shown } from "@/features/channels/shown";
import { formatTelemetry, telemetry } from "@/features/channels/telemetry";
import { channelUnits } from "@/features/channels/units";
import { TraceWindow } from "@/features/channels/trace";
import { inOrder, isActive } from "@/features/events/event";
import { LevelIcon, LOOKS } from "@/features/events/event-bar";
import { TileCanvas } from "@/features/grid/tile-canvas";
import { Readings } from "@/features/schematic/canvas/canvas-contents";
import { ChannelWatch } from "@/features/schematic/canvas/channel-watch";
import { createWidget } from "@/features/schematic/model/document";
import { loadFont } from "@/features/schematic/model/text";
import { TimeWindowRows } from "@/features/schematic/panels/time-window-rows";
import { ChartTime, fixedSpan, isOpen, type TimeWindow } from "@/features/schematic/widgets/chart-time";
import { clockParts } from "@/features/timeline/labels";
import { timeline } from "@/features/timeline/timeline";
import { cn } from "@/lib/cn";
import { follow, visibilityInterval } from "@/lib/follow";
import type { Result } from "@/lib/result";
import { subscribeTheme } from "@/lib/theme";
import { loadDeviceChannels } from "./api";
import { channelKey, isLeaf, readbackKey, type Node } from "./node";
import { PRIORITY_OPTIONS } from "./node-trees";
import { deviceName, loadedNodes, nodesOf, onNodesRefresh } from "./nodes";
import { openDetails } from "./open-details";

const findLeaf = (nodes: readonly Node[], id: string) => nodes.find((node) => node.id === id && isLeaf(node));
const findDetailed = (id?: string) => (id ? (findLeaf(nodesOf("Channels"), id) ?? findLeaf(nodesOf("Devices"), id)) : undefined);
const findDevice = (id?: string) => (id ? findLeaf(nodesOf("Devices"), id) : undefined);

export function DetailsPanel(props: { id: string; deviceId?: string }) {
  const node = createMemo(() => findDetailed(props.id));
  const openedFrom = createMemo(() => findDevice(props.deviceId));
  const isArchived = () => Boolean(loadedNodes("Channels") && loadedNodes("Devices") && !node());
  createEffect(isArchived, (isArchived) => {
    if (isArchived) closeSidePanel();
  });
  const isDevice = () => node()?.type === "DEVICE";

  return (
    <RightPanel label="Details panel" onClose={closeSidePanel}>
      <Show when={node()}>
        {(node) => (
          <>
            <div class={cn("flex shrink-0 items-center gap-1 pt-1 pr-1 pb-px text-[13px]", openedFrom() ? "pl-1" : "pl-3")}>
              <Show when={openedFrom()}>
                {(device) => <IconButton icon={ArrowLeftIcon} label={`Back to ${device().name}`} onClick={() => openDetails(device().id)} />}
              </Show>
              <h2 class="min-w-0 flex-1 font-medium text-neutral-200">
                <OverflowText class={cn(!isDevice() && "font-mono")}>{node().name}</OverflowText>
              </h2>
              <Show when={isDevice()}>
                <span class="shrink-0 font-mono text-neutral-500">{node().key}</span>
              </Show>
              <IconButton icon={CloseIcon} label="Close details" onClick={closeSidePanel} />
            </div>
            <Show when={isDevice()} fallback={<ChannelDetails channel={node()} />}>
              <DeviceDetails device={node()} />
            </Show>
          </>
        )}
      </Show>
    </RightPanel>
  );
}

const Description = (props: { text: string; class?: string }) => (
  <Show when={props.text}>
    <p class={cn("text-[13px] break-words whitespace-pre-line text-neutral-400", props.class)}>{props.text}</p>
  </Show>
);

function ChannelDetails(props: { channel: Node }) {
  const isCommand = () => props.channel.type === "COMMAND";
  // A command has no values of its own, so its state channel is shown.
  const measured = createMemo(() => {
    const channels = nodesOf("Channels");
    if (!isCommand()) return channels.find((channel) => channel.id === props.channel.id) ?? props.channel;
    const key = readbackKey(channels, props.channel);
    return key ? channels.find((channel) => channelKey(channel) === key) : undefined;
  });
  const source = () => {
    const node = measured();
    return node ? channelKey(node) : undefined;
  };
  // The unit comes from the same lookup as the schematic. It is read after `measured` to follow tree loads.
  const unit = () => (measured() ? channelUnits.get(source() ?? "") : undefined);
  const priority = () => PRIORITY_OPTIONS.find(({ value }) => value === props.channel.priority);

  return (
    <PaddedScrollArea>
      <div class="flex flex-col gap-3">
        <Show when={source()} keyed>
          {(key) => (
            <div class="flex flex-col gap-2">
              <CurrentValue channel={key} unit={unit()} />
              <Show when={measured()?.dataType !== "str"}>
                <ChannelChart channel={key} curve={measured()?.dataType === "bool" ? "step" : "linear"} unit={unit()} />
              </Show>
            </div>
          )}
        </Show>
        <Show when={isCommand()}>
          <dl>
            <Show when={source()}>
              <DetailRow label="State">{source()}</DetailRow>
            </Show>
            <DetailRow label="Priority" isText>
              <span class={priority()?.labelClass}>{priority()?.label}</span>
            </DetailRow>
          </dl>
        </Show>
        <Description text={props.channel.description} />
        <Show when={source()} keyed>
          {(key) => <ChannelTrace channel={key} />}
        </Show>
      </div>
    </PaddedScrollArea>
  );
}

function CurrentValue(props: { channel: string; unit?: string }) {
  const channel = untrack(() => props.channel);
  const [tick, setTick] = createSignal(0);
  onCleanup(shown.subscribe(channel, () => setTick((count) => count + 1)));
  const text = createMemo(() => {
    tick();
    return formatTelemetry(shown.latest(channel));
  });
  const isStale = createMemo(() => {
    tick();
    return shown.isStale(channel);
  });
  const isLoading = createMemo(() => {
    tick();
    return shown.isLoading(channel);
  });
  const hasValue = () => text() !== UNKNOWN;
  return (
    <div class="flex h-10 min-w-0 items-center gap-3">
      <div class="flex min-w-0 flex-1 items-baseline gap-2 font-mono text-xl text-neutral-100 tabular-nums">
        <Show
          when={!isLoading()}
          fallback={
            <span role="status" class="flex items-center gap-2 font-sans text-[13px] text-neutral-400">
              <Spinner />
              Loading
            </span>
          }
        >
          <OverflowText>{text()}</OverflowText>
        </Show>
        <Show when={hasValue()}>
          <span class="shrink-0 text-[13px] text-neutral-400">{props.unit}</span>
        </Show>
      </div>
      <Show when={hasValue() && isStale()}>
        <span class="flex h-6 shrink-0 items-center rounded-[2px] bg-danger px-2 text-xs font-medium text-surface">
          Stale
        </span>
      </Show>
    </div>
  );
}

const DetailRow = (props: { label: string; isPart?: boolean; isText?: boolean; children: JSX.Element }) => (
  <div class={cn("flex h-6.5 min-w-0 items-center justify-between gap-4 text-[13px]", props.isPart && "pl-3")}>
    <dt class="shrink-0 text-neutral-400">{props.label}</dt>
    <dd class={cn("min-w-0", !props.isText && "font-mono tabular-nums", props.isPart ? "text-neutral-400" : "text-neutral-200")}>
      <OverflowText>{props.children}</OverflowText>
    </dd>
  </div>
);

const onRefresh = visibilityInterval(500);

const UNKNOWN = "--";
const formatMs = (ms?: number | null) => {
  if (ms === null || ms === undefined) return UNKNOWN;
  return Math.abs(ms) < 1000 ? `${formatTelemetry(ms)} ms` : `${formatTelemetry(ms / 1000)} s`;
};

const formatClock = (ahead?: number | null) =>
  ahead === null || ahead === undefined ? UNKNOWN : `${formatMs(Math.abs(ahead))} ${ahead < 0 ? "behind" : "ahead"}`;

// In the clock of the timeline, like the times under the chart. The date is only shown when it is not today.
function formatMoment(moment: number): string {
  const { date, value } = clockParts(moment, 1, timeline.clock);
  return !date || date === clockParts(Date.now(), 1, timeline.clock).date ? value : `${date} ${value}`;
}

function ChannelTrace(props: { channel: string }) {
  const channel = untrack(() => props.channel);
  const readings = new TraceWindow();
  const [isStale, setStale] = createSignal(telemetry.isStale(channel));
  const add = () => {
    setStale(telemetry.isStale(channel));
    const [time, trace] = [telemetry.time(channel), telemetry.trace(channel)];
    if (time !== undefined && trace) readings.add(time, trace);
  };
  onCleanup(telemetry.subscribe(channel, add, STALE_MS, true));
  const isLive = follow(timeline.subscribe, () => timeline.isLive);
  // The latency is measured live and not recorded, so the past and a stale channel have none.
  const isMeasured = () => isLive() && !isStale();
  const snapshot = follow(onRefresh, () => {
    const time = telemetry.time(channel);
    return {
      trace: readings.read(),
      lastReading: timeline.isLive && time !== undefined ? formatMoment(time) : undefined,
      sender: telemetry.trace(channel)?.device,
    };
  });
  const device = () => {
    const sender = snapshot().sender;
    return sender ? deviceName(sender) : undefined;
  };
  const rateText = () => {
    const rate = snapshot().trace.rate;
    return rate === null ? UNKNOWN : `${Number(rate.toPrecision(3))} Hz`;
  };

  return (
    <>
      <Show when={device() || snapshot().lastReading}>
        <dl>
          <Show when={device()}>
            <DetailRow label="Device" isText>
              {device()}
            </DetailRow>
          </Show>
          <Show when={snapshot().lastReading}>
            <DetailRow label="Last reading">{snapshot().lastReading}</DetailRow>
          </Show>
        </dl>
      </Show>
      <Show when={isMeasured()}>
        <dl>
          <DetailRow label="Rate">{rateText()}</DetailRow>
          <DetailRow label="Device clock">{formatClock(snapshot().trace.clock)}</DetailRow>
          <DetailRow label="Latency">{formatMs(snapshot().trace.total)}</DetailRow>
          <DetailRow label="In the device" isPart>
            {formatMs(snapshot().trace.inDevice)}
          </DetailRow>
          <DetailRow label="Device to API" isPart>
            {formatMs(snapshot().trace.toApi)}
          </DetailRow>
          <DetailRow label="In the API" isPart>
            {formatMs(snapshot().trace.inApi)}
          </DetailRow>
          <DetailRow label="API to interface" isPart>
            {formatMs(snapshot().trace.toViewer)}
          </DetailRow>
        </dl>
      </Show>
    </>
  );
}

function ChartExtremes(props: { channel: string; widgetId: string; time: TimeWindow; chartTime: ChartTime; unit?: string }) {
  const refreshed = follow(onRefresh, () => performance.now());
  const extremes = createMemo(() => {
    refreshed();
    const span = fixedSpan(props.time);
    if (!span) return props.chartTime.historyOf(props.channel, props.time.timeRange * 1000, true)?.extremes();
    return props.chartTime.historyIn(props.widgetId, props.channel, span)?.extremes(isOpen(span) ? span : undefined);
  });
  const withUnit = (value: number) => `${formatTelemetry(value)} ${props.unit ?? ""}`;
  return (
    <Show when={extremes()}>
      {(extremes) => (
        <dl class="mt-1">
          <DetailRow label="Highest">{withUnit(extremes()[1])}</DetailRow>
          <DetailRow label="Lowest">{withUnit(extremes()[0])}</DetailRow>
        </dl>
      )}
    </Show>
  );
}

function ChannelChart(props: { channel: string; curve: "linear" | "step"; unit?: string }) {
  const [time, setTime] = createSignal<TimeWindow>({ timeWindow: "sliding", timeRange: 60, startTime: 0, endTime: 0 });
  const widget = createMemo(() => ({
    ...createWidget(
      "chart",
      { x: 0, y: 0 },
      // A fixed time keeps the chosen range true while the timeline shows a selection.
      { showLabel: false, showLegend: false, hasFixedTime: true, ...time(), curves: [{ channel: props.channel, curve: props.curve }] },
    ),
    // The same chart keeps its line until the samples of a new time are loaded.
    id: "details",
  }));
  let canvas: HTMLCanvasElement | undefined;
  let tile: TileCanvas | undefined;
  let frame: number | null = null;
  let isDisposed = false;
  const redraw = () => {
    if (isDisposed) return;
    frame ??= requestAnimationFrame(() => {
      frame = null;
      chartTime.startFrame(null);
      tile?.draw(widget(), false, chartTime, false);
    });
  };
  const chartTime = new ChartTime(redraw);
  const point = (x: number, y: number) => {
    if (tile) tile.pointer = { x, y };
    redraw();
  };
  const leave = () => {
    if (tile) tile.pointer = null;
    redraw();
  };

  const watch = new ChannelWatch(redraw);
  createEffect(widget, (current) => {
    watch.update([current]);
    redraw();
  });
  onSettled(() => {
    if (!canvas) return;
    tile = new TileCanvas(canvas, redraw);
    const stopWatchingTheme = subscribeTheme(redraw);
    void loadFont().then(redraw);
    return () => {
      isDisposed = true;
      watch.stop();
      chartTime.leave();
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      stopWatchingTheme();
      tile?.stop();
      tile = undefined;
    };
  });

  return (
    <>
      <canvas
        ref={(element) => (canvas = element)}
        role="group"
        aria-label="Chart"
        onMouseMove={({ offsetX, offsetY }) => point(offsetX, offsetY)}
        onMouseLeave={leave}
        class="h-44 w-full rounded-[2px]"
      >
        <Readings widgets={[widget()]} />
      </canvas>
      <div class="-ml-2 flex flex-col gap-2 [&_.grid>label]:text-neutral-400">
        <TimeWindowRows values={[time()]} onChange={([changed]) => setTime(changed)} />
      </div>
      <Show when={props.curve === "linear"}>
        <ChartExtremes channel={props.channel} widgetId={widget().id} time={time()} chartTime={chartTime} unit={props.unit} />
      </Show>
    </>
  );
}

function DeviceDetails(props: { device: Node }) {
  const id = untrack(() => props.device.key);
  const [keys, setKeys] = createSignal<Result<ReadonlySet<string>>>();
  const load = async () => {
    const loaded = await loadDeviceChannels(id);
    setKeys(loaded);
  };
  void load();
  onCleanup(onNodesRefresh(load));

  const channels = createMemo(() => {
    const loaded = keys();
    return loaded?.ok ? nodesOf("Channels").filter((channel) => isLeaf(channel) && loaded.value.has(channelKey(channel))) : null;
  });
  const events = follow(telemetry.onEventsChange, telemetry.events);
  const active = createMemo(() => inOrder(events().filter((event) => isActive(event) && event.device === id)));
  const { scrollRef, first, end } = createRowsInView(() => channels()?.length ?? 0);
  const shown = createMemo(() => (channels() ?? []).slice(first(), end()));

  return (
    <ScrollArea ref={scrollRef} class="flex flex-col px-1 pb-1">
      <For each={active()} keyed={(event) => event.id}>
        {(event) => (
          <div class={cn("mb-px flex h-6.5 shrink-0 items-center gap-2 rounded-[2px] px-2 text-[13px]", LOOKS[event().level].active)}>
            <LevelIcon level={event().level} />
            <OverflowText>{event().text}</OverflowText>
          </div>
        )}
      </For>
      <Description text={props.device.description} class="px-2 py-1" />
      <Show
        when={channels()}
        fallback={
          <Show when={keys()} fallback={<LoadingState label="Loading channels" />}>
            <LoadError what="channels" onRetry={load} />
          </Show>
        }
      >
        {(channels) => (
          <Show when={channels().length > 0} fallback={<p class="px-2 py-1 text-[13px] text-neutral-400">No channels yet</p>}>
            <div class="relative shrink-0" style={{ height: rowsHeight(channels().length) }}>
              <For each={shown()} keyed={(channel) => channel.id}>
                {(channel, index) => (
                  <button
                    type="button"
                    onClick={() => openDetails(channel().id, props.device.id)}
                    style={{ position: "absolute", top: rowsHeight(first() + index()) }}
                    class={cn(TREE_ROW, "px-2 font-mono tabular-nums text-neutral-400 hover:bg-surface-hover hover:text-neutral-200")}
                  >
                    <OverflowText class="flex-1">{channel().name}</OverflowText>
                    <span class="flex max-w-1/2 shrink-0 gap-1.5 text-neutral-200">
                      <LiveValue channel={channelKey(channel())} staleClass="text-danger" />
                      <Show when={channel().unit}>
                        <span class="shrink-0 text-neutral-500">{channel().unit}</span>
                      </Show>
                    </span>
                  </button>
                )}
              </For>
            </div>
          </Show>
        )}
      </Show>
    </ScrollArea>
  );
}
