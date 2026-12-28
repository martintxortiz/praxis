import { isFiniteNumber, isRecord, isText, parseJson } from "../../lib/values.ts";
import { readEvents, type LiveEvent } from "../events/event.ts";
import type { TelemetryValue } from "./telemetry.ts";

export type ConnectionState = "connecting" | "connected" | "disconnected";

const RETRY_MS = 1000;
const SILENCE_MS = 5000;
export const STALE_MS = 5000;
const STALE_CHECK_MS = 500;

type Peak = readonly [time: number, value: TelemetryValue];
const NO_PEAKS: readonly Peak[] = [];

interface Reading {
  readonly value: TelemetryValue;
  readonly time: number;
  readonly peaks: readonly Peak[];
  readonly receivedAt: number;
}

interface Listener {
  readonly notify: () => void;
  readonly staleMs: number;
}

const isValue = (value: unknown): value is TelemetryValue => value === null || ["number", "string", "boolean"].includes(typeof value);

const isPeak = (peak: unknown): peak is Peak => Array.isArray(peak) && isFiniteNumber(peak[0]) && isValue(peak[1]);

export function createLiveSource(initialUrl = "") {
  const listeners = new Map<string, Set<Listener>>();
  const readings = new Map<string, Reading>();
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
      if (wasLost) for (const listener of treeListeners) listener();
      wasLost = false;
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
    wasLost = true;
    close("disconnected");
    retryTimer = setTimeout(connect, RETRY_MS);
  }

  function close(next: ConnectionState) {
    clearTimeout(silenceTimer);
    clearTimeout(retryTimer);
    const closed = socket;
    socket = null;
    closed?.close();
    setState(next);
  }

  function checkStale() {
    const now = performance.now();
    for (const [channel, { receivedAt }] of readings) {
      for (const { notify, staleMs } of listeners.get(channel) ?? []) {
        const staleAt = receivedAt + staleMs;
        if (staleAt > checkedAt && staleAt <= now) notify();
      }
    }
    checkedAt = now;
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
      const now = performance.now();
      staleTimer ??= setInterval(checkStale, STALE_CHECK_MS);
      revision++;
      for (const [channel, value] of Object.entries(message.values)) {
        if (!listeners.has(channel) || !isValue(value)) continue;
        const time = measuredAt[channel];
        const between = newPeaks[channel];
        const age = ages[channel];
        readings.set(channel, {
          value,
          time: isFiniteNumber(time) ? time : Date.now(),
          peaks: Array.isArray(between) ? between.filter(isPeak) : NO_PEAKS,
          receivedAt: now - (isFiniteNumber(age) ? age : 0),
        });
        notify(channel);
      }
    }
    if ("events" in message) {
      events = readEvents(message.events);
      systems = Array.isArray(message.systems) ? message.systems.filter(isText) : [];
      for (const listener of eventListeners) listener();
    }
    if (message.treeChanged === true) for (const listener of treeListeners) listener();
  }

  const notify = (channel: string) => listeners.get(channel)?.forEach((listener) => listener.notify());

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
    const message = JSON.stringify({ channels: [...listeners.keys()] });
    socket.send(message);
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
      const reading = readings.get(channel);
      return reading !== undefined && performance.now() - reading.receivedAt >= staleMs;
    },
    time: (channel: string) => readings.get(channel)?.time,
    peaks: (channel: string) => readings.get(channel)?.peaks ?? NO_PEAKS,
    revision: () => revision,
    subscribe(channel: string, notify: () => void, staleMs = STALE_MS) {
      const listener: Listener = { notify, staleMs };
      const channelListeners = listeners.get(channel) ?? new Set();
      if (channelListeners.size === 0) queueChoice();
      listeners.set(channel, channelListeners.add(listener));
      start();
      return () => {
        if (!channelListeners.delete(listener) || channelListeners.size > 0) return;
        listeners.delete(channel);
        readings.delete(channel);
        revision++;
        queueChoice();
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
