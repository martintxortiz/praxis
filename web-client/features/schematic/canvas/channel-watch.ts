import { channelHistory } from "../../channels/history.ts";
import { telemetry } from "../../channels/telemetry.ts";
import { TIME_RANGES } from "../widgets/chart.ts";
import type { Widget } from "../widgets/registry.ts";
import { sourcesOf, staleMs } from "../widgets/source.ts";

export class ChannelWatch {
  private readonly subscriptions = new Map<string, () => void>();
  private readonly redraw: () => void;

  constructor(redraw: () => void) {
    this.redraw = redraw;
  }

  update(widgets: readonly Widget[]) {
    const shown = new Map<string, () => () => void>();
    for (const w of widgets) {
      for (const source of sourcesOf(w)) {
        const { channel } = source;
        if (w.kind === "chart") {
          const range = TIME_RANGES[w.timeRange];
          shown.set(`${channel} ${range}`, () => channelHistory.subscribe(channel, range, this.redraw));
        } else {
          shown.set(`${channel} stale ${source.staleAfter}`, () => telemetry.subscribe(channel, this.redraw, staleMs(source)));
        }
      }
    }
    for (const [key, subscribe] of shown) {
      if (!this.subscriptions.has(key)) this.subscriptions.set(key, subscribe());
    }
    for (const [key, unsubscribe] of this.subscriptions) {
      if (shown.has(key)) continue;
      unsubscribe();
      this.subscriptions.delete(key);
    }
  }

  stop() {
    this.update([]);
  }
}
