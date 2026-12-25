import { isRecord, parseJson } from "../../lib/values.ts";
import type { TelemetrySource, TelemetryValue } from "./telemetry.ts";

export type ConnectionState = "connecting" | "connected" | "disconnected";

const RETRY_MS = 1000;
/** The API sends something every second. After a longer silence the connection is dead, even if the browser still calls it open. */
const SILENCE_MS = 5000;

const isValue = (value: unknown): value is TelemetryValue => value === null || ["number", "string", "boolean"].includes(typeof value);

/**
 * Live values from the API, over one WebSocket for the whole page. It opens when first needed and reconnects by itself.
 * The API only sends the channels someone listens to, and only when they change.
 * Without a connection there are no values, so an old value is never shown as if it were live.
 */
export function createLiveSource(url: string) {
  const listeners = new Map<string, Set<() => void>>();
  const values = new Map<string, TelemetryValue>();
  const stateListeners = new Set<() => void>();
  const treeListeners = new Set<() => void>();
  const bytes = { received: 0, sent: 0 };
  let state: ConnectionState = "connecting";
  let socket: WebSocket | null = null;
  let isStarted = false;
  let wasLost = false;
  let isChoiceQueued = false;
  let silenceTimer: ReturnType<typeof setTimeout> | undefined;

  const setState = (next: ConnectionState) => {
    if (state === next) return;
    state = next;
    for (const listener of stateListeners) listener();
  };

  function start() {
    if (isStarted) return;
    isStarted = true;
    connect();
  }

  function connect() {
    setState("connecting");
    const opened = new WebSocket(url);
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

  /** Does not wait for the browser to report the socket as closed, because that can take minutes on a dead connection. */
  function disconnect() {
    clearTimeout(silenceTimer);
    wasLost = true;
    const closed = socket;
    socket = null;
    closed?.close();
    const lost = [...values.keys()];
    values.clear();
    setState("disconnected");
    for (const channel of lost) notify(channel);
    setTimeout(connect, RETRY_MS);
  }

  function receive(data: unknown) {
    expectMessage();
    if (typeof data !== "string") return;
    bytes.received += data.length;
    const message = parseJson(data);
    if (!isRecord(message)) return;
    if (isRecord(message.values)) {
      for (const [channel, value] of Object.entries(message.values)) {
        if (!listeners.has(channel) || !isValue(value)) continue;
        values.set(channel, value);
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

  const source: TelemetrySource = {
    latest: (channel) => values.get(channel),
    subscribe(channel, listener) {
      const channelListeners = listeners.get(channel) ?? new Set();
      if (channelListeners.size === 0) queueChoice();
      listeners.set(channel, channelListeners.add(listener));
      start();
      return () => {
        if (!channelListeners.delete(listener) || channelListeners.size > 0) return;
        listeners.delete(channel);
        values.delete(channel);
        queueChoice();
      };
    },
  };

  return {
    ...source,
    url,
    state: () => state,
    /** Total size of the messages since the page was loaded. */
    bytes: (direction: keyof typeof bytes) => bytes[direction],
    onStateChange: listen(stateListeners),
    /** A device added channels to the tree, or may have while there was no connection. */
    onTreeChange: listen(treeListeners),
  };
}
