export type TelemetryValue = number | string | boolean | null;

export interface SineWaveConfig {
  offset: number;
  amplitude: number;
  frequencyHz: number;
  phase: number;
}

const TWO_PI = Math.PI * 2;

export function formatTelemetryValue(
  value: TelemetryValue | undefined,
  { precision = 1, fallback = "--" }: { precision?: number; fallback?: string } = {},
): string {
  if (value === null || value === undefined) return fallback;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return fallback;
    const formatted = value.toFixed(precision);
    return formatted.charCodeAt(0) === 45 && Number(formatted) === 0
      ? (0).toFixed(precision)
      : formatted;
  }
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  return value;
}

export function deriveSineWaveConfig(channel: string): SineWaveConfig {
  let hash = 2166136261;
  for (let i = 0; i < channel.length; i++) {
    hash ^= channel.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  hash >>>= 0;
  return {
    offset: 15 + (hash % 70),
    amplitude: 3 + ((hash >>> 8) % 9),
    frequencyHz: 0.12 + (((hash >>> 16) % 24) / 100),
    phase: (((hash >>> 24) & 0xff) / 255) * TWO_PI,
  };
}

export function evaluateSineWave(config: SineWaveConfig, timeSec: number): number {
  return (
    config.offset +
    config.amplitude * Math.sin(TWO_PI * config.frequencyHz * timeSec + config.phase)
  );
}

/**
 * Lightweight client-side telemetry simulator with isolated per-channel
 * subscriptions and Strict-Mode-safe deferred timer teardown.
 */
export function createTelemetrySimulator({
  intervalMs = 100,
  channels = {},
  now = () => Date.now(),
}: {
  intervalMs?: number;
  channels?: Record<string, Partial<SineWaveConfig>>;
  now?: () => number;
} = {}) {
  const listeners = new Map<string, Set<() => void>>();
  const latest = new Map<string, TelemetryValue>();
  const configs = new Map<string, SineWaveConfig>();
  let timer: ReturnType<typeof setInterval> | null = null;
  let stopTimer: ReturnType<typeof setTimeout> | null = null;

  const getConfig = (channel: string): SineWaveConfig => {
    let config = configs.get(channel);
    if (!config) {
      config = { ...deriveSineWaveConfig(channel), ...channels[channel] };
      configs.set(channel, config);
    }
    return config;
  };

  const emitChannel = (channel: string, timeSec: number) => {
    latest.set(channel, evaluateSineWave(getConfig(channel), timeSec));
    const subs = listeners.get(channel);
    if (subs) for (const fn of subs) fn();
  };

  const stop = () => {
    if (stopTimer !== null) clearTimeout(stopTimer);
    if (timer !== null) clearInterval(timer);
    stopTimer = null;
    timer = null;
  };

  const subscribe = (channel: string, listener: () => void) => {
    if (stopTimer !== null) {
      clearTimeout(stopTimer);
      stopTimer = null;
    }
    let set = listeners.get(channel);
    const isNew = !set;
    if (!set) listeners.set(channel, (set = new Set()));
    set.add(listener);

    if (isNew) emitChannel(channel, now() / 1000);
    if (timer === null) {
      timer = setInterval(() => {
        const t = now() / 1000;
        for (const [ch, subs] of listeners) {
          latest.set(ch, evaluateSineWave(getConfig(ch), t));
          for (const fn of subs) fn();
        }
      }, intervalMs);
    }

    return () => {
      set.delete(listener);
      if (set.size === 0) {
        listeners.delete(channel);
        configs.delete(channel);
      }
      if (listeners.size === 0 && stopTimer === null) {
        stopTimer = setTimeout(() => {
          stopTimer = null;
          if (listeners.size === 0) stop();
        }, 0);
      }
    };
  };

  return {
    subscribe,
    getLatest: (channel: string): TelemetryValue | undefined => latest.get(channel),
    stop,
  };
}

export const telemetry = createTelemetrySimulator({
  intervalMs: 16,
});
