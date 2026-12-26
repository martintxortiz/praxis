import { isFiniteNumber, isRecord, parseJson } from "../../lib/values.ts";
import type { TelemetryValue } from "./telemetry.ts";

export type ConnectionState = "connecting" | "connected" | "disconnected";

const RETRY_MS = 1000;
/** The API sends something every second. After a longer silence the connection is dead, even if the browser still calls it open. */
const SILENCE_MS = 5000;

/** A value and when it was measured, in Unix milliseconds by the clock of the device. */
type Peak = readonly [time: number, value: TelemetryValue];
const NO_PEAKS: readonly Peak[] = [];

const isValue = (value: unknown): value is TelemetryValue => value === null || ["number", "string", "boolean"].includes(typeof value);

const isPeak = (peak: unknown): peak is Peak => Array.isArray(peak) && isFiniteNumber(peak[0]) && isValue(peak[1]);

/**
 * Live values from the API, over one WebSocket for the whole page. It opens when first needed and reconnects by itself.
 * The API only sends the channels someone listens to, and only when they change.
 * Without a connection there are no values, so an old value is never shown as if it were live.
 */
export function createLiveSource(initialUrl = "") {
  const listeners = new Map<string, Set<() => void>>();
  const values = new Map<string, TelemetryValue>();
  const times = new Map<string, number>();
  const peaks = new Map<string, readonly Peak[]>();
  const stateListeners = new Set<() => void>();
  const treeListeners = new Set<() => void>();
  const bytes = { received: 0, sent: 0 };
  let url = initialUrl;
  let revision = 0;
  let state: ConnectionState = "connecting";
  let socket: WebSocket | null = null;
  let isStarted = false;
  let wasLost = false;
  let isChoiceQueued = false;
  let silenceTimer: ReturnType<typeof setTimeout> | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;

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
    notifyState(); // The address changed, also when the state did not.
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
      // Devices may have added channels in the meantime.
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

  /** Does not wait for the browser to report the socket as closed, because that can take minutes on a dead connection. */
  function close(next: ConnectionState) {
    clearTimeout(silenceTimer);
    clearTimeout(retryTimer);
    const closed = socket;
    socket = null;
    closed?.close();
    const lost = [...values.keys()];
    values.clear();
    peaks.clear();
    revision++;
    setState(next);
    for (const channel of lost) notify(channel);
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
      revision++;
      for (const [channel, value] of Object.entries(message.values)) {
        if (!listeners.has(channel) || !isValue(value)) continue;
        const time = measuredAt[channel];
        values.set(channel, value);
        times.set(channel, isFiniteNumber(time) ? time : Date.now());
        const between = newPeaks[channel];
        if (Array.isArray(between)) peaks.set(channel, between.filter(isPeak));
        else peaks.delete(channel);
        notify(channel);
      }
    }
    if (message.treeChanged === true) for (const listener of treeListeners) listener();
  }

  const notify = (channel: string) => listeners.get(channel)?.forEach((listener) => listener());

  /** Tells the API which channels to send. Waits a moment, because a schematic subscribes to all of its channels at once. */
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
    latest: (channel: string) => values.get(channel),
    /** When the latest value was measured, in Unix milliseconds by the clock of the device. */
    time: (channel: string) => times.get(channel),
    /** The lowest and highest value between the latest value and the one before it, from old to new. For signals that change quickly. */
    peaks: (channel: string) => peaks.get(channel) ?? NO_PEAKS,
    /** Goes up whenever any value may have changed. */
    revision: () => revision,
    /** Calls `listener` whenever the channel has a new value. Returns the function that stops it. */
    subscribe(channel: string, listener: () => void) {
      const channelListeners = listeners.get(channel) ?? new Set();
      if (channelListeners.size === 0) queueChoice();
      listeners.set(channel, channelListeners.add(listener));
      start();
      return () => {
        if (!channelListeners.delete(listener) || channelListeners.size > 0) return;
        listeners.delete(channel);
        values.delete(channel);
        times.delete(channel);
        peaks.delete(channel);
        revision++;
        queueChoice();
      };
    },
    get url() {
      return url;
    },
    setUrl,
    state: () => state,
    /** Total size of the messages since the page was loaded. */
    bytes: (direction: keyof typeof bytes) => bytes[direction],
    onStateChange: listen(stateListeners),
    /** A device added channels to the tree, or may have while there was no connection. */
    onTreeChange: listen(treeListeners),
  };
}
