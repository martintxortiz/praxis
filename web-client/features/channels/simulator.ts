import type { TelemetrySource } from "./telemetry.ts";

const INTERVAL_MS = 16;

/** Fake telemetry: gives each channel its own steady sine wave, derived from its name. Runs only while someone listens. */
export function createSimulator(): TelemetrySource {
  const listeners = new Map<string, Set<() => void>>();
  const values = new Map<string, number>();
  let timer: ReturnType<typeof setInterval> | undefined;

  const update = () => {
    for (const [channel, channelListeners] of listeners) {
      values.set(channel, sineWave(channel, Date.now() / 1000));
      for (const listener of channelListeners) listener();
    }
  };

  return {
    latest: (channel) => values.get(channel),
    time: () => Date.now(),
    subscribe(channel, listener) {
      const channelListeners = listeners.get(channel) ?? new Set();
      listeners.set(channel, channelListeners.add(listener));
      values.set(channel, sineWave(channel, Date.now() / 1000));
      timer ??= setInterval(update, INTERVAL_MS);
      listener();
      return () => {
        channelListeners.delete(listener);
        if (channelListeners.size === 0) listeners.delete(channel);
        if (listeners.size > 0) return;
        clearInterval(timer);
        timer = undefined;
      };
    },
  };
}

function sineWave(channel: string, seconds: number): number {
  let hash = 2166136261; // FNV-1a
  for (let i = 0; i < channel.length; i++) hash = Math.imul(hash ^ channel.charCodeAt(i), 16777619);
  hash >>>= 0;
  const offset = 15 + (hash % 70);
  const amplitude = 3 + ((hash >>> 8) % 9);
  const frequency = 0.12 + ((hash >>> 16) % 24) / 100;
  const phase = (hash >>> 24) / 255;
  return offset + amplitude * Math.sin(2 * Math.PI * (frequency * seconds + phase));
}
