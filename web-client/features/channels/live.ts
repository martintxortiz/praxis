import { isFiniteNumber, isRecord, isText, parseJson } from "../../lib/values.ts";
import { readEvents, type LiveEvent } from "../events/event.ts";
import type { TelemetryValue } from "./telemetry.ts";
import { readTrace, type Trace } from "./trace.ts";

export type ConnectionState = "connecting" | "connected" | "disconnected";

const RETRY_MS = 1000;
const SILENCE_MS = 5000;
export const STALE_MS = 5000;
const STALE_CHECK_MS = 500;
// The API sends the last value of a channel at once, and any message at least once per second. So a later message without a value means
// that the channel never had one. The wait is longer than a slow connection needs, because older messages can still be on their way.
const ANSWER_MS = 3000;

type Peak = readonly [time: number, value: TelemetryValue];
const NO_PEAKS: readonly Peak[] = [];

interface Reading {
  readonly value: TelemetryValue;
  readonly time: number;
  readonly peaks: readonly Peak[];
  readonly receivedAt: number | null;
  readonly trace?: Trace;
}

interface Listener {
  readonly notify: () => void;
  readonly staleMs: number;
  readonly isTraced: boolean;
}

export const isValue = (value: unknown): value is TelemetryValue =>
  value === null || isFiniteNumber(value) || typeof value === "string" || typeof value === "boolean";

const isPeak = (peak: unknown): peak is Peak => Array.isArray(peak) && isFiniteNumber(peak[0]) && isValue(peak[1]);

export function createLiveSource(initialUrl = "") {
  const listeners = new Map<string, Set<Listener>>();
  const readings = new Map<string, Reading>();
  // The channels without an answer from the API, and when they were asked for. A channel that never had a value gets no value as answer.
  const unanswered = new Map<string, number>();
  const stateListeners = new Set<() => void>();
  const treeListeners = new Set<() => void>();
  const eventListeners = new Set<() => void>();
  const bytes = { received: 0, sent: 0 };
  let url = initialUrl;
  let revision = 0;
  let events: readonly LiveEvent[] = [];
  let systems: readonly string[] = [];
  let state: ConnectionState = "connecting";
  let socket: WebSocket | null = null;
  let isStarted = false;
  let wasLost = false;
  let isChoiceQueued = false;
  let silenceTimer: ReturnType<typeof setTimeout> | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let staleTimer: ReturnType<typeof setInterval> | undefined;
  let checkedAt = 0;

  const notifyState = () => {
    for (const listener of stateListeners) listener();
  };

  const setState = (next: ConnectionState) => {
    if (state === next) return;
    state = next;
    notifyState();
  };

  function setUrl(nextUrl: string) {
    if (!nextUrl || nextUrl === url) return;
    url = nextUrl;
    close("connecting");
    notifyState();
    if (isStarted) connect();
  }

  function start() {
    if (isStarted) return;
    isStarted = true;
    if (url) connect();
  }

  function connect() {
    if (!url) return;
    clearTimeout(retryTimer);
    setState("connecting");
    let opened: WebSocket;
    try {
      opened = new WebSocket(url);
    } catch {
      disconnect();
      return;
    }
    socket = opened;
    expectMessage();
    opened.onopen = () => {
      if (socket !== opened) return;
      setState("connected");
      sendChoice();
      if (!wasLost) return;
      wasLost = false;
      for (const listener of treeListeners) listener();
      notifyUnanswered();
    };
    opened.onmessage = ({ data }) => {
      if (socket === opened) receive(data);
    };
    opened.onclose = () => {
      if (socket === opened) disconnect();
    };
  }

  function expectMessage() {
    clearTimeout(silenceTimer);
    silenceTimer = setTimeout(disconnect, SILENCE_MS);
  }

  function disconnect() {
    const isNews = !wasLost;
    wasLost = true;
    close("disconnected");
    if (isNews) notifyUnanswered();
    retryTimer = setTimeout(connect, RETRY_MS);
  }

  function stopStaleTimer() {
    if (staleTimer === undefined) return;
    clearInterval(staleTimer);
    staleTimer = undefined;
  }

  function stopStaleTimerIfIdle() {
    if (staleTimer === undefined) return;
    for (const { receivedAt } of readings.values()) {
      if (receivedAt !== null) return;
    }
    stopStaleTimer();
  }

  function close(next: ConnectionState) {
    clearTimeout(silenceTimer);
    clearTimeout(retryTimer);
    const closed = socket;
    socket = null;
    closed?.close();
    for (const channel of readings.keys()) markStale(channel);
    for (const channel of unanswered.keys()) unanswered.set(channel, Infinity);
    stopStaleTimer();
    setState(next);
  }

  // Keep the displayed value until the channel sends another valid sample.
  function markStale(channel: string) {
    const reading = readings.get(channel);
    if (!reading || reading.receivedAt === null) return;
    readings.set(channel, { ...reading, receivedAt: null });
    for (const { notify, staleMs } of listeners.get(channel) ?? []) {
      if (staleMs !== Infinity && reading.receivedAt + staleMs > checkedAt) notify();
    }
  }

  function checkStale() {
    const now = performance.now();
    let hasUpcoming = false;
    for (const [channel, { receivedAt }] of readings) {
      if (receivedAt === null) continue;
      for (const { notify, staleMs } of listeners.get(channel) ?? []) {
        if (staleMs === Infinity) continue;
        const staleAt = receivedAt + staleMs;
        if (staleAt > checkedAt && staleAt <= now) notify();
        else if (staleAt > now) hasUpcoming = true;
      }
    }
    checkedAt = now;
    if (!hasUpcoming) stopStaleTimer();
  }

  function receive(data: unknown) {
    expectMessage();
    if (typeof data !== "string") return;
    bytes.received += data.length;
    const message = parseJson(data);
    if (!isRecord(message)) return;
    if (isRecord(message.values)) {
      const measuredAt = isRecord(message.times) ? message.times : {};
      const newPeaks = isRecord(message.peaks) ? message.peaks : {};
      const ages = isRecord(message.ages) ? message.ages : {};
      const traces = isRecord(message.traces) ? message.traces : {};
      const now = performance.now();
      staleTimer ??= setInterval(checkStale, STALE_CHECK_MS);
      revision++;
      for (const [channel, value] of Object.entries(message.values)) {
        if (!listeners.has(channel)) continue;
        if (!isValue(value)) {
          markStale(channel);
          continue;
        }
        unanswered.delete(channel);
        const time = measuredAt[channel];
        const between = newPeaks[channel];
        const age = ages[channel] === undefined ? 0 : ages[channel];
        readings.set(channel, {
          value,
          time: isFiniteNumber(time) ? time : Date.now(),
          peaks: Array.isArray(between) ? between.filter(isPeak) : NO_PEAKS,
          receivedAt: value !== null && isFiniteNumber(age) && age >= 0 ? now - age : null,
          trace: readTrace(traces[channel]),
        });
        notify(channel);
      }
    }
    for (const [channel, askedAt] of unanswered) {
      if (performance.now() - askedAt < ANSWER_MS) continue;
      unanswered.delete(channel);
      notify(channel);
    }
    if ("events" in message) {
      events = readEvents(message.events);
      systems = Array.isArray(message.systems) ? message.systems.filter(isText) : [];
      for (const listener of eventListeners) listener();
    }
    if (message.treeChanged === true) for (const listener of treeListeners) listener();
  }

  const notify = (channel: string) => listeners.get(channel)?.forEach((listener) => listener.notify());

  const notifyUnanswered = () => {
    for (const channel of unanswered.keys()) notify(channel);
  };

  function queueChoice() {
    if (isChoiceQueued) return;
    isChoiceQueued = true;
    queueMicrotask(() => {
      isChoiceQueued = false;
      sendChoice();
    });
  }

  function sendChoice() {
    if (state !== "connected" || !socket) return;
    if (socket.readyState !== undefined && socket.readyState !== WebSocket.OPEN) return;
    const traced = [...listeners].flatMap(([channel, own]) => ([...own].some(({ isTraced }) => isTraced) ? [channel] : []));
    const message = JSON.stringify({ channels: [...listeners.keys()], traced: traced.length > 0 ? traced : undefined });
    socket.send(message);
    for (const [channel, askedAt] of unanswered) if (askedAt === Infinity) unanswered.set(channel, performance.now());
    bytes.sent += message.length;
  }

  const listen = (set: Set<() => void>) => (listener: () => void) => {
    set.add(listener);
    start();
    return () => void set.delete(listener);
  };

  return {
    latest: (channel: string) => readings.get(channel)?.value,
    isStale(channel: string, staleMs = STALE_MS) {
      const receivedAt = readings.get(channel)?.receivedAt;
      return receivedAt === undefined || receivedAt === null || performance.now() - receivedAt >= staleMs;
    },
    // Without a connection nothing is on its way, so then nothing loads.
    isLoading: (channel: string) => unanswered.has(channel) && !wasLost,
    time: (channel: string) => readings.get(channel)?.time,
    peaks: (channel: string) => readings.get(channel)?.peaks ?? NO_PEAKS,
    trace: (channel: string) => readings.get(channel)?.trace,
    revision: () => revision,
    subscribe(channel: string, notify: () => void, staleMs = STALE_MS, isTraced = false) {
      const listener: Listener = { notify, staleMs, isTraced };
      const channelListeners = listeners.get(channel) ?? new Set();
      if (channelListeners.size === 0) unanswered.set(channel, Infinity);
      if (channelListeners.size === 0 || isTraced) queueChoice();
      listeners.set(channel, channelListeners.add(listener));
      start();
      return () => {
        if (!channelListeners.delete(listener)) return;
        if (isTraced || channelListeners.size === 0) queueChoice();
        if (channelListeners.size > 0) return;
        listeners.delete(channel);
        readings.delete(channel);
        unanswered.delete(channel);
        stopStaleTimerIfIdle();
        revision++;
      };
    },
    get url() {
      return url;
    },
    setUrl,
    state: () => state,
    bytes: (direction: keyof typeof bytes) => bytes[direction],
    onStateChange: listen(stateListeners),
    onTreeChange: listen(treeListeners),
    events: () => events,
    systems: () => systems,
    onEventsChange: listen(eventListeners),
  };
}
